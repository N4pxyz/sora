const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const ANIMEIN_HOST = "https://animeinweb.com";
const ANIMEIN_PATH = "/api/proxy/3/2";

async function getAnimeTitles(tmdbId, mediaType) {
  const titles = new Set();
  try {
    const type = mediaType === "movie" ? "movie" : "tv";
    const tmdbHost = "https://api." + "themoviedb.org";
    const tmdbUrl = tmdbHost + "/3/" + type + "/" + tmdbId + "?api_key=" + TMDB_API_KEY;
    const tmdbRes = await fetch(tmdbUrl);
    const tmdbData = await tmdbRes.json();

    const mainTitle = tmdbData.title || tmdbData.name;
    const origTitle = tmdbData.original_title || tmdbData.original_name;
    if (mainTitle) titles.add(mainTitle);
    if (origTitle) titles.add(origTitle);

    if (mainTitle) {
      const jikanHost = "https://api." + "jikan.moe";
      const jikanUrl = jikanHost + "/v4/anime?q=" + encodeURIComponent(mainTitle) + "&limit=2";
      const jikanRes = await fetch(jikanUrl);
      const jikanData = await jikanRes.json();
      if (Array.isArray(jikanData.data)) {
        for (const anime of jikanData.data) {
          if (anime.title) titles.add(anime.title);
          if (anime.title_english) titles.add(anime.title_english);
        }
      }
    }
  } catch (e) {
    return ["ERR_META: " + e.message];
  }
  return Array.from(titles);
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const streams = [];
  const epNum = mediaType === "movie" ? 1 : Number(episode) || 1;
  const seasonNum = Number(season) || 1;
  const baseApi = ANIMEIN_HOST + ANIMEIN_PATH;

  try {
    const titles = await getAnimeTitles(tmdbId, mediaType);
    if (titles.length === 0 || titles[0].startsWith("ERR_META")) {
      streams.push({
        name: "AnimeIn [DEBUG]",
        title: "Gagal ambil judul TMDB: " + (titles[0] || "Kosong"),
        url: "https://example.com",
        quality: "INFO"
      });
      return streams;
    }

    let matchedMovie = null;
    let lastStatus = "Belum cek";

    for (const rawTitle of titles) {
      const queries = seasonNum > 1
        ? [rawTitle + " Season " + seasonNum, rawTitle]
        : [rawTitle];

      for (const q of queries) {
        const searchUrl = baseApi + "/movie/search?keyword=" + encodeURIComponent(q) + "&page=0";
        const res = await fetch(searchUrl, {
          headers: {
            "User-Agent": "okhttp/4.12.0",
            "Accept": "application/json"
          }
        });

        lastStatus = "HTTP " + res.status + " (" + q + ")";
        if (!res.ok) continue;

        const json = await res.json();
        const results = json?.data?.movie || json?.data || [];

        if (Array.isArray(results) && results.length > 0) {
          matchedMovie = results[0];
          break;
        }
      }
      if (matchedMovie) break;
    }

    if (!matchedMovie || !matchedMovie.id) {
      streams.push({
        name: "AnimeIn [DEBUG]",
        title: "Tidak ketemu di AnimeIn | " + lastStatus,
        url: "https://example.com",
        quality: "INFO"
      });
      return streams;
    }

    const epListUrl = baseApi + "/episode/list?id_movie=" + matchedMovie.id + "&page=0";
    const epRes = await fetch(epListUrl, {
      headers: { "User-Agent": "okhttp/4.12.0" }
    });
    const epJson = await epRes.json();
    const episodes = epJson?.data?.episode || epJson?.data || [];

    const targetEp = episodes.find(
      (ep) => Number(ep.index) === epNum || Number(ep.episode) === epNum
    );

    if (!targetEp || !targetEp.id) {
      streams.push({
        name: "AnimeIn [DEBUG]",
        title: "Anime ketemu (" + matchedMovie.title + "), tapi Ep " + epNum + " tidak ada",
        url: "https://example.com",
        quality: "INFO"
      });
      return streams;
    }

    const streamApiUrl = baseApi + "/episode/stream?id_episode=" + targetEp.id;
    const streamRes = await fetch(streamApiUrl, {
      headers: { "User-Agent": "okhttp/4.12.0" }
    });
    const streamJson = await streamRes.json();
    const serverList = streamJson?.data?.server || streamJson?.data || [];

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
          "Referer": ANIMEIN_HOST + "/"
        }
      });
    }

    if (streams.length === 0) {
      streams.push({
        name: "AnimeIn [DEBUG]",
        title: "Ep " + epNum + " ada, tapi daftar server kosong",
        url: "https://example.com",
        quality: "INFO"
      });
    }
  } catch (err) {
    streams.push({
      name: "AnimeIn [ERROR]",
      title: "Crash: " + err.message,
      url: "https://example.com",
      quality: "ERR"
    });
  }

  return streams;
}

module.exports = { getStreams };
