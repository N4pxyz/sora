const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const API_BASES = [
  "https://xyz-api." + "animein.net",
  "https://api." + "animein.net"
];
const GATE_URL = "https://gate." + "nextanimelist.com";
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

// Normalisasi teks untuk pencocokan judul yang ketat
function normalizeTitle(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Cek apakah judul hasil pencarian benar-benar cocok dengan judul target & season
function isTitleMatch(candidateTitle, targetTitles, seasonNum) {
  const candNorm = normalizeTitle(candidateTitle);
  if (!candNorm) return false;

  // 1. Pastikan mengandung kata inti dari salah satu variasi judul target
  let baseMatch = false;
  for (const t of targetTitles) {
    const tNorm = normalizeTitle(t)
      .replace(/\b(season|s|part|cour)\s*\d+\b/g, "")
      .replace(/\b\d+(st|nd|rd|th)\s*season\b/g, "")
      .trim();
    if (!tNorm) continue;

    // Ambil 2 kata pertama yang signifikan (minimal 3 huruf) atau seluruh judul pendek
    const coreWords = tNorm.split(" ").filter((w) => w.length >= 3).slice(0, 3);
    if (coreWords.length > 0 && coreWords.every((w) => candNorm.includes(w))) {
      baseMatch = true;
      break;
    }
  }
  if (!baseMatch) return false;

  // 2. Cek kecocokan Season
  const seasonRegex = /\b(?:season|s)\s*0*(\d+)\b|\b(\d+)(?:st|nd|rd|th)\s*season\b/i;
  const m = candNorm.match(seasonRegex);
  const candSeason = m ? Number(m[1] || m[2]) : 1;

  return candSeason === seasonNum;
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

    const searchPaths = ["data/movie/find", "3/2/explore/movie"];

    // Buat daftar query: coba dengan season dulu jika S2+, lalu judul dasar
    const querySet = new Set();
    for (const rawTitle of titles) {
      const cleanBase = rawTitle.split(":")[0].trim();
      if (seasonNum > 1) {
        querySet.add(rawTitle + " Season " + seasonNum);
        if (cleanBase !== rawTitle) querySet.add(cleanBase + " Season " + seasonNum);
      }
      querySet.add(rawTitle);
      if (cleanBase !== rawTitle && cleanBase.length >= 4) querySet.add(cleanBase);
    }

    for (const q of querySet) {
      for (const path of searchPaths) {
        const res = await animeinApi(bases, path, { page: "1", query: q });
        if (!res) continue;
        const list = extractArray(res.json, ["movie", "movies", "list", "items", "results"]);
        if (list.length === 0) continue;

        // Cari item yang benar-benar cocok judul & season-nya
        const exact = list.find((item) =>
          isTitleMatch(item.title || item.movie_title, titles, seasonNum)
        );
        if (exact) {
          matchedMovie = exact;
          activeBase = res.base;
          break;
        }
      }
      if (matchedMovie) break;
    }

    const movieId = matchedMovie && (matchedMovie.id || matchedMovie.id_movie);
    if (!movieId) return [];

    // Ambil daftar episode
    const epRes = await animeinApi([activeBase, ...bases], "3/2/movie/episode/" + movieId, {});
    const episodes = extractArray(epRes && epRes.json, ["episode", "episodes", "list"]);

    const targetEp = episodes.find((ep, idx) => {
      const num = Number(ep.index || ep.episode || ep.number);
      return (!isNaN(num) ? num : idx + 1) === epNum;
    });

    if (!targetEp || !targetEp.id) return [];

    // Ambil link stream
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
      const animeTitle = matchedMovie.title || matchedMovie.movie_title || "Anime";

      streams.push({
        name: "AnimeIn (" + serverName + ")",
        title: animeTitle + " - Ep " + epNum + " [Sub Indo]",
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
