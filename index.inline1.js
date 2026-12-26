const SUPABASE_URL = 'https://btbqngxgxsvbcocxxdhk.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJ0YnFuZ3hneHN2YmNvY3h4ZGhrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwNzAwOTUsImV4cCI6MjEwNTY0NjA5NX0.Lf2BYf77Xtkp6zWyuDx8TF9BM9ceEIAG6IFVw3Viso8';
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const IMG_BASE = 'https://image.tmdb.org/t/p/';
let apiKey = localStorage.getItem('tmdb_api_key') || '';
let allProviders = [];
let moreProviders = [];
let selectedProviders = new Set(JSON.parse(localStorage.getItem('my_providers') || '[]'));
let currentType = 'all';
let searchTimer = null;

const el = (id) => document.getElementById(id);

function renderApiStatus(){
  const status = el('apiStatusText');
  if(apiKey){
    status.textContent = `מפתח פעיל (${apiKey.slice(0,4)}…${apiKey.slice(-4)})`;
    status.classList.remove('missing');
  } else {
    status.textContent = 'לא הוגדר מפתח עדיין — הדביקו אחד למטה כדי להתחיל.';
    status.classList.add('missing');
  }
}

function showKeyError(msg){
  el('apiKeyInlineError').style.display = 'block';
  el('apiKeyInlineError').textContent = msg;
}
function hideKeyError(){ el('apiKeyInlineError').style.display = 'none'; }

el('saveKeyInlineBtn').addEventListener('click', async () => {
  const val = el('apiKeyInlineInput').value.trim();
  if(!val){ showKeyError('צריך להזין מפתח API כדי להמשיך.'); return; }
  el('saveKeyInlineBtn').textContent = 'בודק…';
  const ok = await testKey(val);
  el('saveKeyInlineBtn').textContent = 'שמירה';
  if(!ok){ showKeyError('המפתח לא התקבל. ודאו שהעתקתם את ה-API Key (v3 auth) המלא.'); return; }
  hideKeyError();
  apiKey = val;
  localStorage.setItem('tmdb_api_key', apiKey);
  el('apiKeyInlineInput').value = '';
  renderApiStatus();
  scheduleSync();
  loadProviders().then(runQuery);
  loadGenres();
});

// Streaming Availability API (movieofthenight) — closes the Disney+/Israel gap
// that TMDB/JustWatch simply doesn't track. Optional: the rest of the app
// works fully without this key.
const STREAM_API_BASE = 'https://api.movieofthenight.com/v4';
let streamApiKey = localStorage.getItem('stream_api_key') || '';

function renderStreamApiStatus(){
  const status = el('streamApiStatusText');
  if(streamApiKey){
    status.textContent = `מפתח פעיל (${streamApiKey.slice(0,4)}…${streamApiKey.slice(-4)})`;
    status.classList.remove('missing');
  } else {
    status.textContent = 'לא הוגדר — דיסני+ לא ייכלל בחיפוש האוטומטי';
    status.classList.add('missing');
  }
}

el('saveStreamKeyBtn').addEventListener('click', () => {
  const val = el('streamApiKeyInput').value.trim();
  streamApiKey = val;
  if(val) localStorage.setItem('stream_api_key', val); else localStorage.removeItem('stream_api_key');
  el('streamApiKeyInput').value = '';
  renderStreamApiStatus();
});

async function fetchStreamJSON(path, params = {}){
  const url = new URL(`${STREAM_API_BASE}${path}`);
  Object.entries(params).forEach(([k, v]) => { if(v !== undefined && v !== null && v !== '') url.searchParams.set(k, v); });
  const r = await fetch(url, { headers: { 'X-API-Key': streamApiKey } });
  if(!r.ok) throw new Error('stream_api_error');
  return r.json();
}

function isDisneySelected(){
  return selectedIL.has('disney');
}

function isDisneyAvailable(show){
  const opts = (show.streamingOptions && show.streamingOptions.il) || [];
  return opts.some(o => o.service && o.service.id === 'disney' && o.type === 'subscription');
}

function parseStreamShow(show){
  if(!show.tmdbId) return null;
  const [type, idStr] = show.tmdbId.split('/');
  if(type !== 'movie' && type !== 'tv') return null;
  const year = show.releaseYear || show.firstAirYear || null;
  const poster = show.imageSet && show.imageSet.verticalPoster
    ? (show.imageSet.verticalPoster.w360 || show.imageSet.verticalPoster.w480 || show.imageSet.verticalPoster.w240)
    : null;
  return {
    id: idStr,
    type,
    title: show.title,
    date: year ? `${year}-01-01` : '',
    poster: null,
    posterUrl: poster,
    rating: typeof show.rating === 'number' ? show.rating / 10 : null,
    popularity: 0,
    flatrate: [{
      provider_id: 'disney-stream-api',
      provider_name: 'Disney Plus',
      logo_path: null,
      logoUrl: 'https://media.movieofthenight.com/services/disney/logo-dark-theme.svg',
    }],
  };
}

async function searchDisneyIL(query){
  try{
    const data = await fetchStreamJSON('/shows/search/title', {
      title: query, country: 'il', output_language: 'he', series_granularity: 'show',
    });
    const results = Array.isArray(data) ? data : [];
    return results
      .filter(isDisneyAvailable)
      .filter(s => currentType === 'all' || (currentType === 'movie' ? s.showType === 'movie' : s.showType === 'series'))
      .map(parseStreamShow)
      .filter(Boolean);
  }catch(e){ return []; }
}

async function browseDisneyIL(){
  try{
    const params = { country: 'il', catalogs: 'disney', series_granularity: 'show', output_language: 'he' };
    if(currentType === 'movie') params.show_type = 'movie';
    if(currentType === 'tv') params.show_type = 'series';
    const data = await fetchStreamJSON('/shows/search/filters', params);
    const results = data.shows || [];
    return results.map(parseStreamShow).filter(Boolean).slice(0, 10);
  }catch(e){ return []; }
}

// tabs
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    el('tabServices').style.display = btn.dataset.tab === 'services' ? 'block' : 'none';
    el('tabSearch').style.display = btn.dataset.tab === 'search' ? 'block' : 'none';
    el('tabRecommend').style.display = btn.dataset.tab === 'recommend' ? 'block' : 'none';
    el('tabFavorites').style.display = btn.dataset.tab === 'favorites' ? 'block' : 'none';
    if(btn.dataset.tab === 'recommend') runRecommend();
    if(btn.dataset.tab === 'favorites') renderMyListsTab();
  });
});

async function testKey(key){
  try{
    const r = await fetch(`https://api.themoviedb.org/3/configuration?api_key=${key}`);
    return r.ok;
  }catch(e){ return false; }
}

async function fetchJSON(path, params={}){
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  url.searchParams.set('api_key', apiKey);
  Object.entries(params).forEach(([k,v]) => url.searchParams.set(k,v));
  const r = await fetch(url);
  if(!r.ok) throw new Error('tmdb_error');
  return r.json();
}

let movieGenreMap = new Map(); // name -> id
let tvGenreMap = new Map();    // name -> id

async function loadGenres(){
  try{
    const [movieG, tvG] = await Promise.all([
      fetchJSON('/genre/movie/list', {language:'he-IL'}),
      fetchJSON('/genre/tv/list', {language:'he-IL'}),
    ]);
    movieGenreMap = new Map(movieG.genres.map(g => [g.name, g.id]));
    tvGenreMap = new Map(tvG.genres.map(g => [g.name, g.id]));

    const allNames = [...new Set([...movieGenreMap.keys(), ...tvGenreMap.keys()])].sort((a,b) => a.localeCompare(b, 'he'));
    const select = el('genreSelect');
    const current = select.value;
    select.innerHTML = '<option value="">כל הז\'אנרים</option>' +
      allNames.map(name => `<option value="${name}">${name}</option>`).join('');
    select.value = current;
  }catch(e){ /* genre filter just won't be available */ }
}

function matchesSelectedGenre(mediaType, genreIds){
  const genreName = el('genreSelect').value;
  if(!genreName) return true;
  const map = mediaType === 'movie' ? movieGenreMap : tvGenreMap;
  const genreId = map.get(genreName);
  if(genreId === undefined) return true; // genre doesn't apply to this media type — don't exclude
  return (genreIds || []).includes(genreId);
}

async function loadProviders(){
  el('providerHint').textContent = 'טוען שירותים זמינים בישראל…';
  try{
    const [movieP, tvP, globalP] = await Promise.all([
      fetchJSON('/watch/providers/movie', {watch_region:'IL', language:'he-IL'}),
      fetchJSON('/watch/providers/tv', {watch_region:'IL', language:'he-IL'}),
      fetchJSON('/watch/providers/movie', {language:'he-IL'}),
    ]);
    const ilMap = new Map();
    [...movieP.results, ...tvP.results].forEach(p => {
      if(!ilMap.has(p.provider_id)) ilMap.set(p.provider_id, p);
    });
    const globalMap = new Map();
    globalP.results.forEach(p => {
      if(!globalMap.has(p.provider_id)) globalMap.set(p.provider_id, p);
    });

    // Resolve each whitelisted service: prefer the IL-region entry (confirmed by TMDB
    // for Israel); fall back to the global catalog entry if TMDB's IL list omits it
    // (this happens — e.g. Disney+ is genuinely available in Israel but sometimes
    // missing from the IL-specific provider list).
    const resolved = [];
    WHITELIST.forEach(w => {
      const fromIL = [...ilMap.values()].find(p => matchesWhitelist(p.provider_name, w));
      const fromGlobal = [...globalMap.values()].find(p => matchesWhitelist(p.provider_name, w));
      const p = fromIL || fromGlobal;
      if(p && !resolved.some(r => r.provider_id === p.provider_id)) resolved.push(p);
    });

    allProviders = resolved;
    moreProviders = [...globalMap.values()]
      .filter(p => !resolved.some(r => r.provider_id === p.provider_id))
      .sort((a,b) => (a.display_priority ?? 999) - (b.display_priority ?? 999) || a.provider_name.localeCompare(b.provider_name))
      .slice(0, 60);
    renderProviders();
    el('providerHint').textContent = 'סמנו את השירותים שאתם מנויים עליהם';
  }catch(e){
    el('providerHint').textContent = 'לא הצלחנו לטעון את רשימת השירותים. בדקו את החיבור לאינטרנט או את המפתח.';
  }
}

// Only services confirmed to genuinely operate in Israel — order here is display order.
const WHITELIST = [
  { names: ['netflix'] },
  { names: ['amazon prime video'] },
  { names: ['apple tv plus', 'apple tv'] },
  { names: ['hbo max', 'max'] },
];
function normalizeProviderName(name){
  return name.toLowerCase().replace(/\+/g, ' plus').replace(/\s+/g, ' ').trim();
}
function matchesWhitelist(providerName, entry){
  const name = normalizeProviderName(providerName);
  return entry.names.includes(name);
}

function makeChip(p){
  const chip = document.createElement('div');
  chip.className = 'chip' + (selectedProviders.has(p.provider_id) ? ' active' : '');
  chip.innerHTML = `<img src="${IMG_BASE}w45${p.logo_path}" alt=""><span>${p.provider_name}</span>`;
  chip.addEventListener('click', () => {
    if(selectedProviders.has(p.provider_id)) selectedProviders.delete(p.provider_id);
    else selectedProviders.add(p.provider_id);
    localStorage.setItem('my_providers', JSON.stringify([...selectedProviders]));
    chip.classList.toggle('active');
    scheduleSync();
    runQuery();
  });
  return chip;
}

function renderProviders(){
  const grid = el('providerGrid');
  grid.innerHTML = '';
  allProviders.forEach(p => grid.appendChild(makeChip(p)));

  if(moreProviders.length){
    const moreWrap = document.createElement('div');
    moreWrap.style.cssText = 'width:100%;margin-top:12px;';
    const toggle = document.createElement('button');
    toggle.className = 'icon-btn';
    toggle.style.cssText = 'width:auto;height:auto;padding:7px 14px;border-radius:999px;font-size:13px;color:var(--muted);';
    toggle.textContent = `עוד שירותי סטרימינג נפוצים בעולם (${moreProviders.length})`;
    const moreGrid = document.createElement('div');
    moreGrid.style.cssText = 'display:none;flex-wrap:wrap;gap:10px;margin-top:12px;';
    moreProviders.forEach(p => moreGrid.appendChild(makeChip(p)));
    toggle.addEventListener('click', () => {
      const showing = moreGrid.style.display === 'flex';
      moreGrid.style.display = showing ? 'none' : 'flex';
      toggle.textContent = showing
        ? `עוד שירותי סטרימינג נפוצים בעולם (${moreProviders.length})`
        : 'הסתרה';
    });
    moreWrap.appendChild(toggle);
    moreWrap.appendChild(moreGrid);
    grid.appendChild(moreWrap);
  }
}

el('typeToggle').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if(!btn) return;
  [...el('typeToggle').children].forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  currentType = btn.dataset.type;
  runQuery();
});

el('searchInput').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runQuery, 450);
});
el('searchShowAll').addEventListener('change', runQuery);
el('genreSelect').addEventListener('change', runQuery);

function setResultsState(html){ el('results').innerHTML = html; }

async function runQuery(){
  if(!apiKey){
    setResultsState('<div class="empty">עוד לא הוגדר מפתח API.<br><b>עברו ללשונית "שירותים וערוצים"</b> והדביקו שם את המפתח כדי להתחיל לחפש.</div>');
    return;
  }
  const query = el('searchInput').value.trim();

  if(selectedProviders.size === 0){
    el('resultsTitle').textContent = query ? `תוצאות עבור "${query}"` : 'פופולרי עכשיו';
    if(!query){
      setResultsState(`<div class="empty">עוד לא סימנתם מנויים.<br><b>סמנו למעלה את השירותים שלכם</b> כדי לראות מה זמין לכם לצפייה, או חפשו כותר ספציפי.</div>`);
      return;
    }
  } else {
    el('resultsTitle').textContent = query ? `תוצאות עבור "${query}"` : 'פופולרי אצלכם עכשיו';
  }

  setResultsState('<div class="spinner"></div>');

  try{
    let items = [];
    if(query){
      items = await searchByText(query);
    } else {
      items = await browseByProviders();
    }
    const emptyHtml = query
      ? `<div class="empty">לא נמצאו תוצאות זמינות עבור "<b>${query}</b>" במנויים שסימנתם.<br>נסו לסמן שירותים נוספים, או לחפש בשם המקורי באנגלית — לפעמים תכנים חדשים עוד לא רשומים במאגר תחת השם העברי.</div>`
      : `<div class="empty">לא מצאנו כרגע תוכן פופולרי במנויים שסימנתם.</div>`;
    renderResults('results', items, emptyHtml);
  }catch(e){
    setResultsState('<div class="empty">משהו השתבש בטעינת התוצאות. נסו שוב בעוד רגע.</div>');
  }
}

let recCategory = 'trending';
let recType = 'all';

el('recCatToggle').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if(!btn) return;
  [...el('recCatToggle').children].forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  recCategory = btn.dataset.cat;
  runRecommend();
});
el('recTypeToggle').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if(!btn) return;
  [...el('recTypeToggle').children].forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  recType = btn.dataset.type;
  runRecommend();
});
el('recOnlyMine').addEventListener('change', runRecommend);

// Builds recommendations from favorites + watched as "taste seeds".
// Favorites count double (they're a stronger taste signal than just having
// watched something). A candidate's score is how many distinct seeds point
// to it — agreement across several liked/seen titles beats one-off
// popularity. Anything already favorited, watched, or on the watchlist is
// excluded, since recommending something already on the plan isn't useful.
async function buildTasteBasedRecommendations(types){
  const favSeeds = favorites.filter(f => types.includes(f.type)).slice(0, 5)
    .map(s => ({ id: s.id, type: s.type, weight: 2 }));
  const watchedSeeds = watched.filter(w => types.includes(w.type))
    .filter(w => !favSeeds.some(f => String(f.id) === String(w.id) && f.type === w.type))
    .slice(0, 5).map(s => ({ id: s.id, type: s.type, weight: 1 }));
  const seeds = [...favSeeds, ...watchedSeeds];

  const scoreMap = new Map(); // key "type+id" -> { item, score }

  await Promise.all(seeds.map(async seed => {
    try{
      const [recData, simData] = await Promise.all([
        fetchJSON(`/${seed.type}/${seed.id}/recommendations`, {language:'he-IL'}).catch(() => ({results: []})),
        fetchJSON(`/${seed.type}/${seed.id}/similar`, {language:'he-IL'}).catch(() => ({results: []})),
      ]);
      const seedCandidates = [...(recData.results || []), ...(simData.results || [])].filter(r => r.poster_path);
      const seenForThisSeed = new Set();
      seedCandidates.forEach(r => {
        const key = seed.type + r.id;
        if(seenForThisSeed.has(key)) return; // one vote per seed, even if both endpoints surfaced it
        seenForThisSeed.add(key);
        const existing = scoreMap.get(key);
        if(existing) existing.score += seed.weight;
        else scoreMap.set(key, { item: normalize(r, seed.type), score: seed.weight });
      });
    }catch(e){ /* skip this seed, keep the rest */ }
  }));

  const excludeKeys = new Set([
    ...favorites.map(f => f.type + f.id),
    ...watched.map(w => w.type + w.id),
    ...watchlist.map(w => w.type + w.id),
  ]);

  return [...scoreMap.values()]
    .filter(({item}) => !excludeKeys.has(item.type + item.id))
    // encode score as the dominant sort key; real popularity only breaks ties
    .map(({item, score}) => ({...item, popularity: score * 1000 + item.popularity}));
}

async function runRecommend(){
  if(!apiKey){
    el('recResults').innerHTML = '<div class="empty">עוד לא הוגדר מפתח API.<br><b>עברו ללשונית "שירותים וערוצים"</b> והדביקו שם את המפתח כדי להתחיל.</div>';
    return;
  }
  if(recCategory === 'based_on_watched' && watched.length === 0 && favorites.length === 0){
    el('recResults').innerHTML = '<div class="empty">עוד לא סימנתם מועדפים או נצפים.<br>לחצו על ה-♥ או ה-👁 על כרטיס כדי שנוכל להציע לכם לפי הטעם שלכם.</div>';
    return;
  }

  el('recResults').innerHTML = '<div class="spinner"></div>';
  try{
    const types = recType === 'all' ? ['movie','tv'] : [recType];
    let all = [];

    if(recCategory === 'based_on_watched'){
      all = await buildTasteBasedRecommendations(types);
    } else {
      for(const type of types){
        let path;
        if(recCategory === 'trending') path = `/trending/${type}/week`;
        else if(recCategory === 'top_rated') path = `/${type}/top_rated`;
        else path = `/${type}/popular`;
        const data = await fetchJSON(path, {language:'he-IL', region:'IL'});
        data.results.filter(r => r.poster_path).forEach(r => all.push(normalize(r, type)));
      }
    }

    // de-dupe
    const seen = new Set();
    all = all.filter(r => {
      const key = r.type + r.id;
      if(seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    all.sort((a,b) => b.popularity - a.popularity);
    let items = all.slice(0, 24);

    const onlyMine = el('recOnlyMine').checked;
    if(onlyMine && selectedProviders.size > 0){
      const withProviders = await Promise.all(items.map(async i => {
        try{
          const prov = await fetchJSON(`/${i.type}/${i.id}/watch/providers`);
          const flatrate = prov.results?.IL?.flatrate || [];
          const matched = flatrate.some(f => selectedProviders.has(f.provider_id));
          return {item: {...i, flatrate}, matched};
        }catch(e){ return {item: i, matched:false}; }
      }));
      items = withProviders.filter(w => w.matched).map(w => w.item);
    }

    const emptyHtml = onlyMine
      ? '<div class="empty">לא נמצא תוכן מומלץ שזמין כרגע במנויים שסימנתם.<br>נסו לבטל את הסינון או לסמן שירותים נוספים.</div>'
      : '<div class="empty">לא הצלחנו לטעון המלצות כרגע.</div>';
    renderResults('recResults', items, emptyHtml);
  }catch(e){
    el('recResults').innerHTML = '<div class="empty">משהו השתבש בטעינת ההמלצות. נסו שוב בעוד רגע.</div>';
  }
}

async function browseByProviders(){
  const providerStr = [...selectedProviders].join('|');
  const types = currentType === 'all' ? ['movie','tv'] : [currentType];
  let all = [];
  const genreName = el('genreSelect').value;
  if(providerStr){
    for(const type of types){
      const genreMap = type === 'movie' ? movieGenreMap : tvGenreMap;
      const genreId = genreName ? genreMap.get(genreName) : undefined;
      if(genreName && genreId === undefined) continue; // this genre doesn't exist for this media type
      const params = {
        watch_region:'IL', with_watch_providers: providerStr, watch_monetization_types:'flatrate',
        sort_by:'popularity.desc', language:'he-IL', 'vote_count.gte': 20
      };
      if(genreId !== undefined) params.with_genres = genreId;
      const data = await fetchJSON(`/discover/${type}`, params);
      data.results.forEach(r => all.push(normalize(r, type)));
    }
  }

  if(isDisneySelected() && streamApiKey){
    const disneyTop = await browseDisneyIL();
    disneyTop.forEach(d => {
      if(!all.some(a => a.type === d.type && String(a.id) === String(d.id))) all.push(d);
    });
  }

  all.sort((a,b) => b.popularity - a.popularity);
  return all.slice(0, 24);
}

async function searchPersonCredits(query){
  try{
    const data = await fetchJSON('/search/person', {query, language:'he-IL'});
    const person = (data.results || [])[0];
    if(!person) return [];
    const credits = await fetchJSON(`/person/${person.id}/combined_credits`, {language:'he-IL'});
    const asCast = credits.cast || [];
    const asDirector = (credits.crew || []).filter(c => c.job === 'Director');
    return [...asCast, ...asDirector];
  }catch(e){ return []; }
}

async function searchByText(query){
  // Fetch several pages of results — a generic word like "אהבה" can match
  // hundreds of titles, and the ones actually available on the person's
  // subscriptions aren't necessarily in TMDB's most-popular first page.
  const PAGES_TO_FETCH = 4; // 4 x 20 = up to 80 candidates
  const pages = await Promise.all(
    Array.from({length: PAGES_TO_FETCH}, (_, i) =>
      fetchJSON('/search/multi', {query, language:'he-IL', page: i + 1}).catch(() => ({results: []}))
    )
  );
  const allResults = pages.flatMap(p => p.results || []);

  // Also check if the query matches a person (actor/director) — if so, pull
  // their filmography in as candidates too, so searching a name works.
  const personCredits = await searchPersonCredits(query);

  const candidates = [...allResults, ...personCredits]
    .filter(r => (r.media_type === 'movie' || r.media_type === 'tv') && (r.poster_path))
    .filter(r => currentType === 'all' || r.media_type === currentType)
    .filter(r => matchesSelectedGenre(r.media_type, r.genre_ids));

  // de-dupe (a title can theoretically repeat across pages if TMDB's ranking shifts)
  const seen = new Set();
  const uniqueCandidates = candidates.filter(r => {
    const key = r.media_type + r.id;
    if(seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const withProviders = await Promise.all(uniqueCandidates.map(async (r) => {
    try{
      const prov = await fetchJSON(`/${r.media_type}/${r.id}/watch/providers`);
      const flatrate = prov.results?.IL?.flatrate || [];
      const matchedIds = flatrate.map(f => f.provider_id).filter(id => selectedProviders.has(id));
      return {item: normalize(r, r.media_type), flatrate, matchedIds};
    }catch(e){
      return {item: normalize(r, r.media_type), flatrate:[], matchedIds:[]};
    }
  }));

  const showAll = el('searchShowAll').checked;
  if(showAll || selectedProviders.size === 0){
    return withProviders.map(w => ({...w.item, flatrate:w.flatrate})).slice(0, 40);
  }

  let matched = withProviders.filter(w => w.matchedIds.length > 0).map(w => ({...w.item, flatrate:w.flatrate}));

  // TMDB/JustWatch doesn't track Disney+ availability for Israel at all, so
  // we check the streaming-availability API separately (one extra call,
  // not per-candidate, to stay well within its free-tier quota).
  if(isDisneySelected() && streamApiKey){
    const disneyMatches = await searchDisneyIL(query);
    disneyMatches.forEach(d => {
      if(!matched.some(m => m.type === d.type && String(m.id) === String(d.id))) matched.push(d);
    });
  }

  return matched;
}

function normalize(r, type){
  return {
    id: r.id, type,
    title: r.title || r.name || '',
    date: r.release_date || r.first_air_date || '',
    poster: r.poster_path,
    rating: r.vote_average,
    popularity: r.popularity || 0,
    flatrate: r.flatrate || null,
    genre_ids: r.genre_ids || (r.genres ? r.genres.map(g => g.id) : []),
  };
}

async function renderResults(containerId, items, emptyHtml){
  const container = el(containerId);
  if(items.length === 0){
    container.innerHTML = emptyHtml;
    return;
  }

  const needsProviders = items.some(i => !i.flatrate);
  let providerMap = {};
  if(needsProviders){
    const results = await Promise.all(items.map(async i => {
      try{
        const prov = await fetchJSON(`/${i.type}/${i.id}/watch/providers`);
        return [i.id + i.type, prov.results?.IL?.flatrate || []];
      }catch(e){ return [i.id + i.type, []]; }
    }));
    providerMap = Object.fromEntries(results);
  }

  container.innerHTML = items.map(i => {
    const flatrate = i.flatrate || providerMap[i.id + i.type] || [];
    const year = i.date ? new Date(i.date).getFullYear() : '';
    const poster = i.posterUrl || (i.poster ? `${IMG_BASE}w342${i.poster}` : '');
    const badges = flatrate.slice(0,5).map(p => `<img src="${p.logoUrl || (IMG_BASE+'w45'+p.logo_path)}" title="${p.provider_name}">`).join('');
    const favActive = isFavorite(i.id, i.type) ? ' active' : '';
    const watchedActive = isWatched(i.id, i.type) ? ' active' : '';
    const watchlistActive = isInWatchlist(i.id, i.type) ? ' active' : '';
    return `
      <div class="card" data-id="${i.id}" data-type="${i.type}">
        <div class="poster" style="background-image:url('${poster}')">
          ${i.rating ? `<span class="rating">★ ${i.rating.toFixed(1)}</span>` : ''}
          <button class="fav-btn${favActive}" data-fav-id="${i.id}" data-fav-type="${i.type}" data-fav-title="${i.title.replace(/"/g,'&quot;')}" data-fav-poster="${i.poster || ''}" data-fav-date="${i.date || ''}" data-fav-rating="${i.rating || ''}">${favActive ? '♥' : '♡'}</button>
          <button class="watched-btn${watchedActive}" title="${watchedActive ? 'ראיתי' : 'סמנו שראיתם'}" data-watched-id="${i.id}" data-watched-type="${i.type}" data-watched-title="${i.title.replace(/"/g,'&quot;')}" data-watched-poster="${i.poster || ''}" data-watched-date="${i.date || ''}" data-watched-rating="${i.rating || ''}">${watchedActive ? '✓' : '👁'}</button>
          <button class="watchlist-btn${watchlistActive}" title="${watchlistActive ? 'ברשימת הצפייה' : 'הוסיפו לרשימת הצפייה'}" data-watchlist-id="${i.id}" data-watchlist-type="${i.type}" data-watchlist-title="${i.title.replace(/"/g,'&quot;')}" data-watchlist-poster="${i.poster || ''}" data-watchlist-date="${i.date || ''}" data-watchlist-rating="${i.rating || ''}">${watchlistActive ? '📌' : '➕'}</button>
        </div>
        <div class="card-body">
          <p class="card-title">${i.title}</p>
          <p class="card-year">${year}${year && i.type === 'tv' ? ' · סדרה' : year ? ' · סרט' : ''}</p>
          <div class="badge-row">${badges}</div>
        </div>
      </div>`;
  }).join('');
}

const IL_SERVICES = [
  {id:'disney', name:'+Disney', url:'https://www.disneyplus.com/he-il'},
  {id:'yes', name:'yes', url:'https://www.yes.co.il'},
  {id:'sting', name:'+STING', url:null},
  {id:'partner', name:'פרטנר TV', url:null},
  {id:'cellcom', name:'סלקום TV', url:null},
  {id:'hot', name:'HOT', url:null},
];
let selectedIL = new Set(JSON.parse(localStorage.getItem('my_il_providers') || '[]'));

function renderILProviders(){
  const grid = el('ilProviderGrid');
  grid.innerHTML = '';
  IL_SERVICES.forEach(s => {
    const chip = document.createElement('div');
    chip.className = 'chip' + (selectedIL.has(s.id) ? ' active' : '');
    chip.innerHTML = `<span>${s.name}</span>`;
    chip.addEventListener('click', () => {
      if(selectedIL.has(s.id)) selectedIL.delete(s.id); else selectedIL.add(s.id);
      localStorage.setItem('my_il_providers', JSON.stringify([...selectedIL]));
      renderILProviders();
      updateILNote();
      scheduleSync();
    });
    grid.appendChild(chip);
  });
}

function updateILNote(){
  const note = el('ilNote');
  if(selectedIL.size === 0){ note.style.display = 'none'; return; }
  note.style.display = 'block';
  const withLinks = IL_SERVICES.filter(s => selectedIL.has(s.id) && s.url);
  const withoutLinks = IL_SERVICES.filter(s => selectedIL.has(s.id) && !s.url);
  let html = withLinks.map(s => `<a href="${s.url}" target="_blank" style="color:var(--teal);margin-inline-start:6px;">${s.name}</a>`).join(' · ');
  if(withoutLinks.length){
    html += (html ? ' · ' : '') + withoutLinks.map(s => s.name).join(' · ') + ' (דרך האפליקציה שלהם)';
  }
  el('ilLinks').innerHTML = html;
}

// favorites
let favorites = JSON.parse(localStorage.getItem('my_favorites') || '[]');

function isFavorite(id, type){
  return favorites.some(f => String(f.id) === String(id) && f.type === type);
}

function toggleFavorite(item){
  const exists = isFavorite(item.id, item.type);
  if(exists){
    favorites = favorites.filter(f => !(String(f.id) === String(item.id) && f.type === item.type));
  } else {
    favorites.push(item);
  }
  localStorage.setItem('my_favorites', JSON.stringify(favorites));
  scheduleSync();
  return !exists;
}

document.addEventListener('click', (e) => {
  const favBtn = e.target.closest('.fav-btn');
  if(favBtn){
    e.stopImmediatePropagation();
    const item = {
      id: favBtn.dataset.favId,
      type: favBtn.dataset.favType,
      title: favBtn.dataset.favTitle,
      poster: favBtn.dataset.favPoster || null,
      date: favBtn.dataset.favDate || '',
      rating: favBtn.dataset.favRating ? parseFloat(favBtn.dataset.favRating) : null,
    };
    const nowActive = toggleFavorite(item);
    favBtn.classList.toggle('active', nowActive);
    favBtn.textContent = nowActive ? '♥' : '♡';
    if(el('tabFavorites').style.display !== 'none') renderMyListsTab();
    return;
  }
});

let myListsType = 'all';
function filterByMyListsType(list){
  return myListsType === 'all' ? list : list.filter(item => item.type === myListsType);
}

function renderFavoritesTab(){
  const emptyHtml = '<div class="empty">עדיין לא סימנתם מועדפים.<br>לחצו על ה-♡ על כרטיס של סרט או סדרה בחיפוש או בהמלצות כדי להוסיף אותו לכאן.</div>';
  renderResults('favResults', filterByMyListsType(favorites), emptyHtml);
}

function renderWatchedTab(){
  const emptyHtml = '<div class="empty">עדיין לא סימנתם מה ראיתם.<br>לחצו על ה-👁 על כרטיס של סרט או סדרה כדי להוסיף אותו לכאן.</div>';
  renderResults('watchedResults', filterByMyListsType(watched), emptyHtml);
}

function renderWatchlistTab(){
  const emptyHtml = '<div class="empty">עדיין לא הוספתם כלום לרשימת הצפייה.<br>לחצו על ה-➕ על כרטיס של סרט או סדרה כדי לשמור אותו לצפייה בהמשך.</div>';
  renderResults('watchlistResults', filterByMyListsType(watchlist), emptyHtml);
}

const MY_LISTS = {
  favorites: { container: 'favResults', title: 'המועדפים שלי', render: () => renderFavoritesTab() },
  watched: { container: 'watchedResults', title: 'מה שראיתי', render: () => renderWatchedTab() },
  watchlist: { container: 'watchlistResults', title: 'לצפייה בהמשך', render: () => renderWatchlistTab() },
};
let myListsView = 'favorites';
function renderMyListsTab(){
  MY_LISTS[myListsView].render();
}
el('myListsToggle').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if(!btn) return;
  [...el('myListsToggle').children].forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  myListsView = btn.dataset.list;
  Object.values(MY_LISTS).forEach(l => { el(l.container).style.display = 'none'; });
  el(MY_LISTS[myListsView].container).style.display = 'grid';
  el('myListsTitle').textContent = MY_LISTS[myListsView].title;
  renderMyListsTab();
});

el('myListsTypeToggle').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if(!btn) return;
  [...el('myListsTypeToggle').children].forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  myListsType = btn.dataset.type;
  renderMyListsTab();
});

// watched list — used to power "based on what I've watched" recommendations
let watched = JSON.parse(localStorage.getItem('my_watched') || '[]');

function isWatched(id, type){
  return watched.some(w => String(w.id) === String(id) && w.type === type);
}

function toggleWatched(item){
  const exists = isWatched(item.id, item.type);
  if(exists){
    watched = watched.filter(w => !(String(w.id) === String(item.id) && w.type === item.type));
  } else {
    watched.unshift(item); // most recently marked first
  }
  localStorage.setItem('my_watched', JSON.stringify(watched));
  scheduleSync();
  return !exists;
}

document.addEventListener('click', (e) => {
  const watchedBtn = e.target.closest('.watched-btn');
  if(watchedBtn){
    e.stopImmediatePropagation();
    const item = {
      id: watchedBtn.dataset.watchedId,
      type: watchedBtn.dataset.watchedType,
      title: watchedBtn.dataset.watchedTitle,
      poster: watchedBtn.dataset.watchedPoster || null,
      date: watchedBtn.dataset.watchedDate || '',
      rating: watchedBtn.dataset.watchedRating ? parseFloat(watchedBtn.dataset.watchedRating) : null,
    };
    const nowActive = toggleWatched(item);
    watchedBtn.classList.toggle('active', nowActive);
    watchedBtn.textContent = nowActive ? '✓' : '👁';
    watchedBtn.title = nowActive ? 'ראיתי' : 'סמנו שראיתם';
    return;
  }
});

// watchlist — "want to watch later". Separate from favorites/watched on
// purpose: it's a plan, not a taste signal, so it's never used to seed
// recommendations, and anything on it is excluded from suggestions.
let watchlist = JSON.parse(localStorage.getItem('my_watchlist') || '[]');

function isInWatchlist(id, type){
  return watchlist.some(w => String(w.id) === String(id) && w.type === type);
}

function toggleWatchlist(item){
  const exists = isInWatchlist(item.id, item.type);
  if(exists){
    watchlist = watchlist.filter(w => !(String(w.id) === String(item.id) && w.type === item.type));
  } else {
    watchlist.unshift(item);
  }
  localStorage.setItem('my_watchlist', JSON.stringify(watchlist));
  scheduleSync();
  return !exists;
}

document.addEventListener('click', (e) => {
  const watchlistBtn = e.target.closest('.watchlist-btn');
  if(watchlistBtn){
    e.stopImmediatePropagation();
    const item = {
      id: watchlistBtn.dataset.watchlistId,
      type: watchlistBtn.dataset.watchlistType,
      title: watchlistBtn.dataset.watchlistTitle,
      poster: watchlistBtn.dataset.watchlistPoster || null,
      date: watchlistBtn.dataset.watchlistDate || '',
      rating: watchlistBtn.dataset.watchlistRating ? parseFloat(watchlistBtn.dataset.watchlistRating) : null,
    };
    const nowActive = toggleWatchlist(item);
    watchlistBtn.classList.toggle('active', nowActive);
    watchlistBtn.textContent = nowActive ? '📌' : '➕';
    watchlistBtn.title = nowActive ? 'ברשימת הצפייה' : 'הוסיפו לרשימת הצפייה';
    return;
  }
});

// content detail modal
document.addEventListener('click', (e) => {
  const card = e.target.closest('.card');
  if(card && card.dataset.id) openDetail(card.dataset.id, card.dataset.type);
});
el('detailCloseBtn').addEventListener('click', closeDetail);

el('openSettingsBtn').addEventListener('click', () => { el('settingsModalBg').style.display = 'flex'; });
el('closeSettingsBtn').addEventListener('click', () => { el('settingsModalBg').style.display = 'none'; });
el('settingsModalBg').addEventListener('click', (e) => {
  if(e.target.id === 'settingsModalBg') el('settingsModalBg').style.display = 'none';
});
el('detailModalBg').addEventListener('click', (e) => {
  if(e.target.id === 'detailModalBg') closeDetail();
});

function closeDetail(){ el('detailModalBg').style.display = 'none'; }

async function openDetail(id, type){
  el('detailModalBg').style.display = 'flex';
  el('detailContent').innerHTML = '<div class="detail-loading">טוען…</div>';
  try{
    const data = await fetchJSON(`/${type}/${id}`, {
      language:'he-IL', append_to_response:'credits,watch/providers'
    });
    const title = data.title || data.name;
    const year = (data.release_date || data.first_air_date || '').slice(0,4);
    const backdrop = data.backdrop_path ? `${IMG_BASE}w780${data.backdrop_path}` : (data.poster_path ? `${IMG_BASE}w780${data.poster_path}` : '');
    const genres = (data.genres || []).map(g => `<span>${g.name}</span>`).join('');
    const runtime = type === 'movie'
      ? (data.runtime ? `${data.runtime} דק'` : '')
      : (data.number_of_seasons ? `${data.number_of_seasons} עונות · ${data.number_of_episodes || ''} פרקים` : '');
    const cast = (data.credits?.cast || []).slice(0,5).map(c => c.name).join(', ');
    const flatrate = data['watch/providers']?.results?.IL?.flatrate || [];
    const providersHtml = flatrate.length
      ? flatrate.map(p => `<div class="prov"><img src="${IMG_BASE}w45${p.logo_path}"><span>${p.provider_name}</span></div>`).join('')
      : '<span style="color:var(--muted);font-size:13px;">לא נמצא זמין בהזרמה בישראל כרגע</span>';

    el('detailContent').innerHTML = `
      <div class="detail-hero" style="background-image:url('${backdrop}')"></div>
      <div class="detail-body">
        <p class="detail-title">${title}</p>
        <p class="detail-meta">
          ${year ? `<b>${year}</b> · ` : ''}${type === 'tv' ? 'סדרה' : 'סרט'}${runtime ? ' · ' + runtime : ''}
          ${data.vote_average ? ' · ★ ' + data.vote_average.toFixed(1) : ''}
        </p>
        ${genres ? `<div class="detail-genres">${genres}</div>` : ''}
        ${data.overview ? `<p class="detail-overview">${data.overview}</p>` : '<p class="detail-overview" style="color:var(--muted);">אין תקציר זמין.</p>'}
        ${cast ? `<p class="detail-section-title">שחקנים עיקריים</p><p class="detail-cast">${cast}</p>` : ''}
        <p class="detail-section-title">זמין להזרמה ב-</p>
        <div class="detail-providers">${providersHtml}</div>
      </div>`;
  }catch(e){
    el('detailContent').innerHTML = '<div class="detail-loading">לא הצלחנו לטעון את הפרטים. נסו שוב.</div>';
  }
}

// backup & restore
el('exportBtn').addEventListener('click', () => {
  const backup = {
    exportedAt: new Date().toISOString(),
    tmdb_api_key: localStorage.getItem('tmdb_api_key') || '',
    stream_api_key: localStorage.getItem('stream_api_key') || '',
    my_providers: JSON.parse(localStorage.getItem('my_providers') || '[]'),
    my_il_providers: JSON.parse(localStorage.getItem('my_il_providers') || '[]'),
    my_favorites: JSON.parse(localStorage.getItem('my_favorites') || '[]'),
    my_watched: JSON.parse(localStorage.getItem('my_watched') || '[]'),
    my_watchlist: JSON.parse(localStorage.getItem('my_watchlist') || '[]'),
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mah-yesh-litzfot-backup-${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

el('importBtn').addEventListener('click', () => el('importFile').click());

el('importFile').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try{
      const data = JSON.parse(reader.result);
      if(data.tmdb_api_key) localStorage.setItem('tmdb_api_key', data.tmdb_api_key);
      if(data.stream_api_key) localStorage.setItem('stream_api_key', data.stream_api_key);
      if(data.my_providers) localStorage.setItem('my_providers', JSON.stringify(data.my_providers));
      if(data.my_il_providers) localStorage.setItem('my_il_providers', JSON.stringify(data.my_il_providers));
      if(data.my_favorites) localStorage.setItem('my_favorites', JSON.stringify(data.my_favorites));
      if(data.my_watched) localStorage.setItem('my_watched', JSON.stringify(data.my_watched));
      if(data.my_watchlist) localStorage.setItem('my_watchlist', JSON.stringify(data.my_watchlist));
      location.reload();
    }catch(err){
      alert('קובץ הגיבוי לא תקין. ודאו שזה קובץ JSON שיוצא מהאפליקציה הזו.');
    }
  };
  reader.readAsText(file);
});

// cloud sync via Supabase — sign in with email (magic link), settings sync to a per-user DB row
let syncUser = null; // set once a session exists
let syncTimer = null;

function currentBackupObject(){
  return {
    tmdb_api_key: localStorage.getItem('tmdb_api_key') || '',
    stream_api_key: localStorage.getItem('stream_api_key') || '',
    my_providers: JSON.parse(localStorage.getItem('my_providers') || '[]'),
    my_il_providers: JSON.parse(localStorage.getItem('my_il_providers') || '[]'),
    my_favorites: JSON.parse(localStorage.getItem('my_favorites') || '[]'),
    my_watched: JSON.parse(localStorage.getItem('my_watched') || '[]'),
    my_watchlist: JSON.parse(localStorage.getItem('my_watchlist') || '[]'),
  };
}

function applyBackupObject(data){
  if(!data) return;
  if(data.tmdb_api_key) localStorage.setItem('tmdb_api_key', data.tmdb_api_key);
  if(data.stream_api_key) localStorage.setItem('stream_api_key', data.stream_api_key);
  if(data.my_providers) localStorage.setItem('my_providers', JSON.stringify(data.my_providers));
  if(data.my_il_providers) localStorage.setItem('my_il_providers', JSON.stringify(data.my_il_providers));
  if(data.my_favorites) localStorage.setItem('my_favorites', JSON.stringify(data.my_favorites));
  if(data.my_watched) localStorage.setItem('my_watched', JSON.stringify(data.my_watched));
  if(data.my_watchlist) localStorage.setItem('my_watchlist', JSON.stringify(data.my_watchlist));
}

function renderSyncStatus(){
  const status = el('syncStatusText');
  const connected = !!syncUser;
  status.textContent = connected ? `מחובר בתור ${syncUser.email} — מסתנכרן אוטומטית` : 'לא מחובר';
  status.classList.toggle('missing', !connected);
  el('syncLoginRow').style.display = connected ? 'none' : 'block';
  el('syncLogoutBtn').style.display = connected ? 'inline-block' : 'none';
}

function showSyncError(msg){ el('syncError').style.display = 'block'; el('syncError').textContent = msg; }
function hideSyncError(){ el('syncError').style.display = 'none'; }

el('syncLoginBtn').addEventListener('click', async () => {
  const email = el('syncEmailInput').value.trim();
  const password = el('syncPasswordInput').value;
  if(!email || !email.includes('@')){ showSyncError('הזינו כתובת מייל תקינה.'); return; }
  if(!password || password.length < 6){ showSyncError('הסיסמה צריכה לפחות 6 תווים.'); return; }
  hideSyncError();
  el('syncLoginBtn').textContent = 'מתחבר…';
  try{
    // try signing in first (existing account)
    const { error: loginError } = await sb.auth.signInWithPassword({ email, password });
    if(loginError){
      // no such account yet — create one
      const { data: signUpData, error: signUpError } = await sb.auth.signUp({ email, password });
      if(signUpError) throw signUpError;
      if(!signUpData.session){
        // shouldn't happen with email confirmation off, but just in case
        showSyncError('נרשמתם, אבל נדרש אישור נוסף. ודאו שכיביתם Confirm email ב-Supabase.');
        el('syncLoginBtn').textContent = 'כניסה / הרשמה';
        return;
      }
    }
    // onAuthStateChange handles the rest (pulling settings, re-rendering)
  }catch(e){
    showSyncError('הכניסה נכשלה. אם זה חשבון קיים, ודאו שהסיסמה נכונה.');
  }
  el('syncLoginBtn').textContent = 'כניסה / הרשמה';
});

el('syncLogoutBtn').addEventListener('click', async () => {
  await sb.auth.signOut({ scope: 'local' });
  syncUser = null;
  renderSyncStatus();
});

function mergeItemLists(localList, cloudList){
  const merged = [...localList];
  cloudList.forEach(cf => {
    if(!merged.some(lf => String(lf.id) === String(cf.id) && lf.type === cf.type)) merged.push(cf);
  });
  return merged;
}

async function pullFromCloud(){
  if(!syncUser) return;
  try{
    const { data, error } = await sb.from('app_backups').select('data').eq('user_id', syncUser.id).maybeSingle();
    if(error) throw error;
    const cloud = (data && data.data) || {};
    const local = currentBackupObject();

    // Merge rather than overwrite, so a stale/empty cloud copy (e.g. from a
    // device that hasn't synced yet) never wipes out real local data.
    const merged = {
      tmdb_api_key: cloud.tmdb_api_key || local.tmdb_api_key,
      stream_api_key: cloud.stream_api_key || local.stream_api_key,
      my_providers: (cloud.my_providers && cloud.my_providers.length) ? cloud.my_providers : local.my_providers,
      my_il_providers: (cloud.my_il_providers && cloud.my_il_providers.length) ? cloud.my_il_providers : local.my_il_providers,
      my_favorites: mergeItemLists(local.my_favorites, cloud.my_favorites || []),
      my_watched: mergeItemLists(local.my_watched, cloud.my_watched || []),
      my_watchlist: mergeItemLists(local.my_watchlist, cloud.my_watchlist || []),
    };
    applyBackupObject(merged);

    // Push the reconciled result back so both sides converge.
    await sb.from('app_backups').upsert({ user_id: syncUser.id, data: merged, updated_at: new Date().toISOString() });
  }catch(e){ /* silent — will retry via normal sync on next change */ }
}

function scheduleSync(){
  if(!syncUser) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    try{
      await sb.from('app_backups').upsert({
        user_id: syncUser.id,
        data: currentBackupObject(),
        updated_at: new Date().toISOString(),
      });
    }catch(e){ /* silent — will retry on next change */ }
  }, 1500);
}

function reloadLocalState(){
  apiKey = localStorage.getItem('tmdb_api_key') || '';
  streamApiKey = localStorage.getItem('stream_api_key') || '';
  selectedProviders = new Set(JSON.parse(localStorage.getItem('my_providers') || '[]'));
  selectedIL = new Set(JSON.parse(localStorage.getItem('my_il_providers') || '[]'));
  favorites = JSON.parse(localStorage.getItem('my_favorites') || '[]');
  watched = JSON.parse(localStorage.getItem('my_watched') || '[]');
  watchlist = JSON.parse(localStorage.getItem('my_watchlist') || '[]');
}

sb.auth.onAuthStateChange(async (event, session) => {
  if(session?.user){
    syncUser = session.user;
    renderSyncStatus();
    await pullFromCloud();
    reloadLocalState();
    renderApiStatus();
    renderStreamApiStatus();
    renderILProviders();
    updateILNote();
    if(apiKey){ loadProviders().then(runQuery); loadGenres(); } else runQuery();
    if(el('tabFavorites').style.display !== 'none') renderMyListsTab();
  } else {
    syncUser = null;
    renderSyncStatus();
  }
});

function init(){
  renderILProviders();
  updateILNote();
  renderApiStatus();
  renderStreamApiStatus();
  renderSyncStatus();
  if(!apiKey){ return; }
  loadProviders().then(runQuery);
  loadGenres();
}

init();

if('serviceWorker' in navigator){
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js').catch(() => {});
  });
}
