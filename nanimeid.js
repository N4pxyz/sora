const cheerio = require("cheerio");

const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
// Sesuaikan domain aktif NanimeID jika suatu saat berpindah domain
const NANIME_BASE = "https://nanime.id";

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Referer": NANIME_BASE
};

async function getAnimeTitles(tmdbId, mediaType) {
  const titles = new Set();
  try {
    const type = mediaType === "movie" ? "movie" : "tv";
    const tmdbRes = await fetch(
      `https://themoviedb.org{type}/${tmdbId}?api_key=${TMDB_API_KEY}`
    );
    const tmdbData = await tmdbRes.json();

    const mainTitle = tmdbData.title || tmdbData.name;
    const origTitle = tmdbData.original_title || tmdbData.original_name;
    if (mainTitle) titles.add(mainTitle);
    if (origTitle) titles.add(origTitle);

    if (mainTitle) {
      const jikanRes = await fetch(
        `https://jikan.moe{encodeURIComponent(mainTitle)}&limit=1`
      );
      const jikanData = await jikanRes.json();
      if (jikanData.data && jikanData.data[0]) {
        const anime = jikanData.data[0];
        if (anime.title) titles.add(anime.title);
        if (anime.title_english) titles.add(anime.title_english);
      }
    }
  } catch (e) {
    console.error("[NanimeID] Metadata error:", e.message);
  }
  return Array.from(titles);
}

// Ekstrak link video langsung (.mp4 / .m3u8) dari halaman embed/player
async function extractDirectVideo(embedUrl) {
  try {
    if (!embedUrl) return null;
    if (embedUrl.startsWith("//")) embedUrl = "https:" + embedUrl;
    if (/\.(mp4|m3u8)(\?|$)/i.test(embedUrl)) return embedUrl;

    const res = await fetch(embedUrl, {
      headers: { ...HEADERS, "Referer": NANIME_BASE }
    });
    const html = await res.text();

    // Cari pola sumber video umum pada player HTML5 / JWPlayer / Plyr
    const m3u8Match = html.match(/["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/i);
    if (m3u8Match) return m3u8Match[1].replace(/\\/g, "");

    const mp4Match = html.match(/["'](https?:\/\/[^"']+\.mp4[^"']*)["']/i);
    if (mp4Match) return mp4Match[1].replace(/\\/g, "");
  } catch (e) {
    console.error("[NanimeID] Extract embed gagal:", e.message);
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

    let animePageUrl = null;
    let animeTitle = "";

    // 1. Cari halaman judul anime di NanimeID
    for (const rawTitle of titles) {
      const query = seasonNum > 1 ? `${rawTitle} Season ${seasonNum}` : rawTitle;
      const searchUrl = `${NANIME_BASE}/?s=${encodeURIComponent(query)}`;
      const res = await fetch(searchUrl, { headers: HEADERS });
      if (!res.ok) continue;

      const html = await res.text();
      const $ = cheerio.load(html);

      const firstCard = $(".bsx a, .animposx a, article a, .listupd a").first();
      const href = firstCard.attr("href");
      if (href && href.startsWith("http")) {
        animePageUrl = href;
        animeTitle = firstCard.attr("title") || firstCard.text().trim() || rawTitle;
        break;
      }
    }

    if (!animePageUrl) return [];

    // 2. Ambil daftar episode dari halaman detail anime
    const detailRes = await fetch(animePageUrl, { headers: HEADERS });
    const detailHtml = await detailRes.text();
    const $detail = cheerio.load(detailHtml);

    let episodeUrl = null;
    $detail(".eplister li a, .episodelist li a, .lstepsiode a").each((_, el) => {
      if (episodeUrl) return;
      const href = $detail(el).attr("href");
      const text = $detail(el).text().trim();
      const numMatch = text.match(/(?:Episode|Eps?\.?)\s*0*(\d+)/i) || text.match(/^0*(\d+)$/);

      if (href && numMatch && Number(numMatch[1]) === epNum) {
        episodeUrl = href;
      }
    });

    // Jika format langsung halaman nonton atau movie
    if (!episodeUrl && mediaType === "movie") {
      episodeUrl = animePageUrl;
    }
    if (!episodeUrl) return [];

    // 3. Ambil iframe / pilihan server dari halaman episode
    const epRes = await fetch(episodeUrl, { headers: HEADERS });
    const epHtml = await epRes.text();
    const $ep = cheerio.load(epHtml);

    const embedUrls = new Set();

    // Iframe default yang sedang aktif
    const mainIframe = $ep("#pembed iframe, .player-embed iframe, iframe").first().attr("src");
    if (mainIframe) embedUrls.add(mainIframe);

    // Opsi server lain dalam dropdown / tab (format base64 di atribut value atau data-video)
    $ep("select.mirror option, .mirror option, .server_option li").each((_, el) => {
      const val = $ep(el).attr("value") || $ep(el).attr("data-video") || "";
      if (!val) return;
      if (val.startsWith("http") || val.startsWith("//")) {
        embedUrls.add(val);
      } else {
        try {
          const decoded = Buffer.from(val, "base64").toString("utf-8");
          const srcMatch = decoded.match(/src=["']([^"']+)["']/i);
          if (srcMatch) embedUrls.add(srcMatch[1]);
        } catch (_) {}
      }
    });

    // 4. Ubah setiap embed menjadi direct video stream agar bisa diputar libmpv di Nuvio
    let idx = 1;
    for (const embed of embedUrls) {
      const directUrl = await extractDirectVideo(embed);
      if (!directUrl) continue;

      const qualityMatch = directUrl.match(/(1080p|720p|480p|360p)/i);
      const quality = qualityMatch ? qualityMatch[1] : "720p";

      streams.push({
        name: `NanimeID (Server ${idx++})`,
        title: `${animeTitle} - Ep ${epNum} [Sub Indo]`,
        url: directUrl,
        quality: quality,
        headers: {
          "User-Agent": HEADERS["User-Agent"],
          "Referer": NANIME_BASE
        }
      });
    }
  } catch (err) {
    console.error("[NanimeID] Error:", err.message);
  }

  return streams;
}

module.exports = { getStreams };
