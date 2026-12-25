const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const ANIMEIN_ENDPOINTS = [
  { host: "https://animeinweb.com", path: "/api/proxy/3/2" },
  { host: "https://animeinweb.com", path: "/api/proxy/3/3" },
  { host: "https://animein.net", path: "/3/2" }
];

async function httpGetJson(url, customHeaders) {
  const headers = Object.assign({
    "User-Agent": "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8"
  }, customHeaders || {});

  if (typeof fetch === "function") {
    const res = await fetch(url, { headers: headers });
    const text = await res.text();
    try {
      return { ok: res.ok, status: res.status, data: JSON.parse(text), raw: text };
    } catch (e) {
      return { ok: false, status: res.status, data: null, raw: text.slice(0, 100) };
    }
  } else if (typeof axios !== "undefined") {
    const res = await axios.get(url, { headers: headers, validateStatus: () => true });
    return { ok: res.status >= 200 && res.status < 300, status: res.status, data: res.data, raw: "" };
  }
  throw new Error("No HTTP client");
}

async function getAnimeTitles(tmdbId, mediaType) {
  const titles = new Set();
  try {
    const type = mediaType === "movie" ? "movie" : "tv";
    const tmdbUrl = "https://api." + "themoviedb.org/3/" + type + "/" + tmdbId + "?api_key=" + TMDB_API_KEY;
    const tmdbRes = await httpGetJson(tmdbUrl);
    if (!tmdbRes.data) return [];

    const tmdbData = tmdbRes.data;
    const mainTitle = tmdbData.title || tmdbData.name;
    const origTitle = tmdbData.original_title || tmdbData.original_name;
    if (mainTitle) titles.add(mainTitle);
    if (origTitle) titles.add(origTitle);

    if (mainTitle) {
      const jikanUrl = "https://api." + "jikan.moe/v4/anime?q=" + encodeURIComponent(mainTitle) + "&limit=2";
      const jikanRes = await httpGetJson(jikanUrl);
      if (jikanRes.data && Array.isArray(jikanRes.data.data)) {
        for (const anime of jikanRes.data.data) {
          if (anime.title) titles.add(anime.title);
          if (anime.title_english) titles.add(anime.title_english);
        }
      }
    }
  } catch (e) {}
  return Array.from(titles);
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const streams = [];
  const epNum = mediaType === "movie" ? 1 : Number(episode) || 1;
  const seasonNum = Number(season) || 1;

  try {
    const titles = await getAnimeTitles(tmdbId, mediaType);
    if (titles.length === 0) return [];

    let matchedMovie = null;
    let activeEndpoint = ANIMEIN_ENDPOINTS[0];

    for (const epConfig of ANIMEIN_ENDPOINTS) {
      const baseApi = epConfig.host + epConfig.path;
      const reqHeaders = {
        "Referer": epConfig.host + "/",
        "Origin": epConfig.host,
        "X-Requested-With": "XMLHttpRequest"
      };

      for (const rawTitle of titles) {
        const queries = seasonNum > 1
          ? [rawTitle + " Season " + seasonNum, rawTitle]
          : [rawTitle];

        for (const q of queries) {
          const searchUrl = baseApi + "/movie/search?keyword=" + encodeURIComponent(q) + "&page=0";
          const res = await httpGetJson(searchUrl, reqHeaders);

          if (!res.ok || !res.data) continue;
          const results = (res.data.data && res.data.data.movie) || res.data.data || [];

          if (Array.isArray(results) && results.length > 0) {
            matchedMovie = results[0];
            activeEndpoint = epConfig;
            break;
          }
        }
        if (matchedMovie) break;
      }
      if (matchedMovie) break;
    }

    if (!matchedMovie || !matchedMovie.id) return [];

    const baseApi = activeEndpoint.host + activeEndpoint.path;
    const reqHeaders = {
      "Referer": activeEndpoint.host + "/",
      "Origin": activeEndpoint.host
    };

    let targetEp = null;
    for (let page = 0; page <= 2; page++) {
      const epListUrl = baseApi + "/episode/list?id_movie=" + matchedMovie.id + "&page=" + page;
      const epRes = await httpGetJson(epListUrl, reqHeaders);
      const episodes = (epRes.data && epRes.data.data && epRes.data.data.episode) || (epRes.data && epRes.data.data) || [];
      if (!Array.isArray(episodes) || episodes.length === 0) break;

      targetEp = episodes.find((ep) => Number(ep.index) === epNum || Number(ep.episode) === epNum);
      if (targetEp) break;
    }

    if (!targetEp || !targetEp.id) return [];

    const streamApiUrl = baseApi + "/episode/stream?id_episode=" + targetEp.id;
    const streamRes = await httpGetJson(streamApiUrl, reqHeaders);
    const serverList = (streamRes.data && streamRes.data.data && streamRes.data.data.server) || (streamRes.data && streamRes.data.data) || [];

    for (const srv of serverList) {
      const videoUrl = srv.link || srv.url || srv.file;
      if (!videoUrl) continue;

      streams.push({
        name: "AnimeIn (" + (srv.server || srv.name || "Server") + ")",
        title: (matchedMovie.title || "Anime") + " - Ep " + epNum + " [Sub Indo]",
        url: videoUrl,
        quality: String(srv.quality || srv.resolusi || "720p"),
        headers: {
          "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36",
          "Referer": activeEndpoint.host + "/"
        }
      });
    }
  } catch (err) {}

  return streams;
}

module.exports = { getStreams };
