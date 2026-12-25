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

      // Ambil juga judul Romaji & Sinonim dari Jikan (MyAnimeList)
      const searchQ = mainTitle || origTitle;
      if (searchQ) {
        const jikanUrl = "https://api." + "jikan.moe/v4/anime?q=" + encodeURIComponent(searchQ) + "&limit=3";
        const jikanData = await httpGetJson(jikanUrl, { "Accept": "application/json" });
        if (jikanData && Array.isArray(jikanData.data)) {
          for (const anime of jikanData.data) {
            if (anime.title) titles.add(anime.title);
            if (anime.title_english) titles.add(anime.title_english);
            if (Array.isArray(anime.title_synonyms)) {
              anime.title_synonyms.forEach((s) => titles.add(s));
            }
          }
        }
      }
    }
  } catch (e) {}
  // Filter hanya judul berhuruf Latin agar bisa dicari di AnimeIn
  return Array.from(titles).filter((t) => /[a-zA-Z0-9]/.test(t));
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

function normalizeTitle(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isTitleMatch(candidateTitle, targetTitles, seasonNum) {
  const candNorm = normalizeTitle(candidateTitle);
  if (!candNorm) return false;

  let baseMatch = false;
  for (const t of targetTitles) {
    const tNorm = normalizeTitle(t)
      .replace(/\b(season|s|part|cour)\s*\d+\b/g, "")
      .replace(/\b\d+(st|nd|rd|th)\s*season\b/g, "")
      .trim();
    if (!tNorm) continue;

    // Jika judul kandidat sama persis atau mengandung seluruh judul target pendek (misal: "Yani Neko")
    if (candNorm.includes(tNorm) || tNorm.includes(candNorm)) {
      if (Math.min(candNorm.length, tNorm.length) >= 5) {
        baseMatch = true;
        break;
      }
    }

    const coreWords = tNorm.split(" ").filter((w) => w.length >= 3).slice(0, 3);
    if (coreWords.length > 0 && coreWords.every((w) => candNorm.includes(w))) {
      baseMatch = true;
      break;
    }
  }
  if (!baseMatch) return false;

  const seasonRegex = /\b(?:season|s)\s*0*(\d+)\b|\b(\d+)(?:st|nd|rd|th)\s*season\b/i;
  const m = candNorm.match(seasonRegex);
  const candSeason = m ? Number(m[1] || m[2]) : 1;

  return candSeason === seasonNum;
}

// Pencarian dengan deteksi parameter key otomatis seperti Animein.kt
async function searchAnimeIn(bases, query) {
  const searchPaths = ["data/movie/find", "3/2/explore/movie"];
  const searchKeys = ["keyword", "search", "query", "q", "title", "name"];

  for (const path of searchPaths) {
    // Ambil baseline (hasil default tanpa kata kunci) untuk mendeteksi jika parameter diabaikan server
    const baseRes = await animeinApi(bases, path, { page: "1" });
    const baseList = extractArray(baseRes && baseRes.json, ["movie", "movies", "list", "items", "results"]);
    const baseIds = baseList.slice(0, 5).map((x) => String(x.id || x.id_movie)).join(",");

    for (const key of searchKeys) {
      const res = await animeinApi(bases, path, { page: "1", [key]: query });
      if (!res) continue;
      const list = extractArray(res.json, ["movie", "movies", "list", "items", "results"]);
      if (list.length === 0) continue;

      // Abaikan jika daftar ID sama persis dengan katalog beranda (baseline)
      const currentIds = list.slice(0, 5).map((x) => String(x.id || x.id_movie)).join(",");
      if (baseIds && currentIds === baseIds) continue;

      return { list, base: res.base };
    }
  }
  return null;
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
      const searchHit = await searchAnimeIn(bases, q);
      if (!searchHit) continue;

      const exact = searchHit.list.find((item) =>
        isTitleMatch(item.title || item.movie_title, titles, seasonNum)
      );
      if (exact) {
        matchedMovie = exact;
        activeBase = searchHit.base;
        break;
      }
    }

    const movieId = matchedMovie && (matchedMovie.id || matchedMovie.id_movie);
    if (!movieId) return [];

    const epRes = await animeinApi([activeBase, ...bases], "3/2/movie/episode/" + movieId, {});
    const episodes = extractArray(epRes && epRes.json, ["episode", "episodes", "list"]);

    const targetEp = episodes.find((ep, idx) => {
      const num = Number(ep.index || ep.episode || ep.number);
      return (!isNaN(num) ? num : idx + 1) === epNum;
    });

    if (!targetEp || !targetEp.id) return [];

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
