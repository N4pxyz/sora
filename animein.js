const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const API_BASES = [
  "https://xyz-api." + "animein.net",
  "https://api." + "animein.net"
];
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

async function animeinApi(path, paramsObj) {
  const extra = Object.entries(paramsObj || {})
    .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v))
    .join("&");
  const queryStr = AUTH_PARAMS + (extra ? "&" + extra : "");

  for (const base of API_BASES) {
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
      if (mainTitle && /[a-zA-Z0-9]/.test(mainTitle)) titles.add(mainTitle);
      if (origTitle && /[a-zA-Z0-9]/.test(origTitle)) titles.add(origTitle);

      const searchQ = mainTitle || origTitle;
      if (searchQ) {
        const jikanUrl = "https://api." + "jikan.moe/v4/anime?q=" + encodeURIComponent(searchQ) + "&limit=2";
        const jikanData = await httpGetJson(jikanUrl, { "Accept": "application/json" });
        if (jikanData && Array.isArray(jikanData.data)) {
          for (const anime of jikanData.data) {
            if (anime.title) titles.add(anime.title);
            if (anime.title_english) titles.add(anime.title_english);
            if (Array.isArray(anime.title_synonyms)) {
              anime.title_synonyms.forEach((s) => {
                if (/[a-zA-Z0-9]/.test(s)) titles.add(s);
              });
            }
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

function normalizeTitle(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Pencocokan judul yang fleksibel tapi tetap mencegah hasil acak seperti Granblue Fantasy nyasar
function scoreCandidate(candidateTitle, targetTitles, seasonNum) {
  const candNorm = normalizeTitle(candidateTitle);
  if (!candNorm) return 0;

  let bestScore = 0;
  for (const t of targetTitles) {
    const tNorm = normalizeTitle(t)
      .replace(/\b(season|s|part|cour)\s*\d+\b/g, "")
      .replace(/\b\d+(st|nd|rd|th)\s*season\b/g, "")
      .trim();
    if (!tNorm || tNorm.length < 3) continue;

    if (candNorm === tNorm) {
      bestScore = Math.max(bestScore, 100);
    } else if (candNorm.includes(tNorm) || tNorm.includes(candNorm)) {
      bestScore = Math.max(bestScore, 80);
    } else {
      const words = tNorm.split(" ").filter((w) => w.length >= 4);
      if (words.length > 0) {
        const matchedWords = words.filter((w) => candNorm.includes(w));
        if (matchedWords.length >= Math.ceil(words.length / 2)) {
          bestScore = Math.max(bestScore, 50 + matchedWords.length * 10);
        }
      }
    }
  }

  if (bestScore === 0) return 0;

  // Cek kecocokan Season
  const seasonRegex = /\b(?:season|s)\s*0*(\d+)\b|\b(\d+)(?:st|nd|rd|th)\s*season\b/i;
  const m = candNorm.match(seasonRegex);
  const candSeason = m ? Number(m[1] || m[2]) : 1;

  if (candSeason === seasonNum) {
    bestScore += 30;
  } else {
    bestScore -= 60; // Penalti jika beda season
  }

  return bestScore;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const streams = [];
  const epNum = mediaType === "movie" ? 1 : Number(episode) || 1;
  const seasonNum = Number(season) || 1;

  try {
    const titles = await getAnimeTitles(tmdbId, mediaType);
    if (titles.length === 0) return [];

    // Ambil maksimal 3 variasi judul teratas agar cepat dan tidak kena timeout Nuvio
    const topTitles = titles.slice(0, 3);
    const queries = new Set();
    for (const t of topTitles) {
      const shortT = t.split(":")[0].trim();
      if (seasonNum > 1) queries.add(shortT + " Season " + seasonNum);
      queries.add(shortT);
    }

    let bestMovie = null;
    let bestScore = 0;
    let activeBase = API_BASES[0];

    for (const q of queries) {
      // Coba kedua endpoint resmi AnimeIn dengan parameter keyword & query
      const attempts = [
        { path: "data/movie/find", params: { page: "1", keyword: q } },
        { path: "3/2/explore/movie", params: { page: "1", keyword: q } },
        { path: "data/movie/find", params: { page: "1", query: q } }
      ];

      for (const att of attempts) {
        const res = await animeinApi(att.path, att.params);
        if (!res) continue;
        const list = extractArray(res.json, ["movie", "movies", "list", "items", "results"]);
        if (list.length === 0) continue;

        for (const item of list) {
          const title = item.title || item.movie_title || "";
          const score = scoreCandidate(title, titles, seasonNum);
          if (score > bestScore) {
            bestScore = score;
            bestMovie = item;
            activeBase = res.base;
          }
        }
        if (bestScore >= 80) break;
      }
      if (bestScore >= 80) break;
    }

    // Minimal skor 40 agar judul acak seperti Granblue Fantasy tidak nyasar
    if (!bestMovie || bestScore < 40) return [];

    const movieId = bestMovie.id || bestMovie.id_movie;
    if (!movieId) return [];

    const epRes = await animeinApi("3/2/movie/episode/" + movieId, {});
    const episodes = extractArray(epRes && epRes.json, ["episode", "episodes", "list"]);

    const targetEp = episodes.find((ep, idx) => {
      const num = Number(ep.index || ep.episode || ep.number);
      return (!isNaN(num) ? num : idx + 1) === epNum;
    });

    if (!targetEp || !targetEp.id) return [];

    const streamRes = await animeinApi("3/2/episode/streamnew/" + targetEp.id, {});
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
      const animeTitle = bestMovie.title || bestMovie.movie_title || "Anime";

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
