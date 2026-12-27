/* ==========================================================================
   Poe Trade Watcher — per-game configuration (PoE 1 + PoE 2)
   --------------------------------------------------------------------------
   One source of truth for everything that differs between the two games:
   trade API roots, site URL shapes, league realms, permanent leagues, the
   poe.ninja economy endpoint, Craft of Exile game key, stat groups and wiki /
   database links. Loaded by the background service worker, the trade-page
   content script, the side panel and the item viewer.

   Game-specific *data and rules* are not in this file: they live in
   ptc-poe1.js and ptc-poe2.js, one profile per game, and this registry hands
   each caller the profile of the game it is working on (`profile(game)`). A
   shared file reads `profile.field`; it never spells out a PoE 1 or a PoE 2
   value itself, so a mistake in one game's profile cannot change the other.

   Exposes `globalThis.PTC_GAMES`. PoE 2 is the default everywhere so existing
   behaviour is preserved exactly when no game is specified.
   ========================================================================== */

(function (root) {
  'use strict';

  const GAMES = {
    poe2: {
      id: 'poe2',
      label: 'PoE 2',
      short: 'PoE2',
      apiRoot: 'https://www.pathofexile.com/api/trade2',
      tradePath: 'trade2',
      /* Path segment between /search/ and the league on the website + API. */
      realm: 'poe2',
      /* Realm filter for the published league list. */
      leagueRealm: 'poe2',
      /* Permanent modes that are never the "current challenge league". */
      permanentLeagues: ['standard', 'hardcore'],
      ninjaUrl: 'https://poe.ninja/poe2/api/economy/exchange/current/overview',
      coeGame: 'poe2',
      statsGroups: ['explicit', 'crafted', 'fractured', 'desecrated'],
      wikiBase: 'https://poe2wiki.net/wiki/',
      dbBase: 'https://poe2db.tw/us/',
      tabPattern: 'https://www.pathofexile.com/trade2/*',
      /* The official PoE 2 trade site can also live on pathofexile2.com, so
         every PoE 2 tab lookup checks both hosts. PoE 1 stays on the original
         site only. */
      tabPatterns: [
        'https://www.pathofexile.com/trade2/*',
        'https://pathofexile2.com/trade/*',
      ],
    },
    poe1: {
      id: 'poe1',
      label: 'PoE 1',
      short: 'PoE1',
      apiRoot: 'https://www.pathofexile.com/api/trade',
      tradePath: 'trade',
      /* PC trade has no realm segment: /trade/search/<league>/<id>. */
      realm: '',
      leagueRealm: 'pc',
      permanentLeagues: ['standard', 'hardcore', 'ruthless', 'hardcore ruthless'],
      ninjaUrl: 'https://poe.ninja/poe1/api/economy/exchange/current/overview',
      coeGame: 'poe1',
      statsGroups: ['explicit', 'implicit', 'fractured', 'crafted', 'veiled', 'enchant', 'scourge', 'delve'],
      wikiBase: 'https://www.poewiki.net/wiki/',
      dbBase: 'https://poedb.tw/us/',
      tabPattern: 'https://www.pathofexile.com/trade/*',
      tabPatterns: ['https://www.pathofexile.com/trade/*'],
    },
  };

  const ORDER = ['poe2', 'poe1'];

  /* The two official trade sites. www.pathofexile.com hosts both games; the
     separate pathofexile2.com site hosts PoE 2 only with its own /api/trade
     root. Anything else is not a trade page the extension works with. */
  const SITE = Object.freeze({
    official: 'pathofexile',
    poe2: 'pathofexile2',
  });

  function siteHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    if (host === 'www.pathofexile.com') return SITE.official;
    if (host === 'pathofexile2.com') return SITE.poe2;
    return '';
  }

  function siteOf(url) {
    if (!url) return '';
    try {
      return siteHost(new URL(url).hostname);
    } catch (error) {
      return '';
    }
  }

  /*
   * The per-game profile: the data and the rules that are only true of that
   * game, kept in ptc-poe1.js and ptc-poe2.js. This registry is the only place
   * that picks between them, and it never throws: a profile that failed to load
   * (or is broken) is replaced by the empty one, so a problem in PoE 1 leaves
   * PoE 2 untouched and the other way around.
   */
  const EMPTY_PROFILE = Object.freeze({
    id: '',
    label: '',
    searchModLists: [],
    desecratedAsExplicit: false,
    skippedStatDomains: ['implicit', 'rune', 'enchant'],
    coeModKeys: [],
    coeDetailsImport: false,
    tradeCategoryByClass: null,
    defaultCurrency: '',
    currencyWeight: null,
    modLegends: [],
    tierCurrency: [],
  });

  function profile(game) {
    const id = normalizeGame(game);
    const found = id === 'poe1' ? root.PTC_POE1 : root.PTC_POE2;
    return found && typeof found === 'object' ? found : EMPTY_PROFILE;
  }

  function normalizeGame(value) {
    let raw = value;
    if (raw && typeof raw === 'object') raw = raw.game;
    raw = String(raw == null ? '' : raw).toLowerCase().trim();
    if (raw === 'poe1' || raw === 'poe' || raw === '1' || raw === 'trade') return 'poe1';
    return 'poe2';
  }

  function config(game) {
    return GAMES[normalizeGame(game)];
  }

  function list() {
    return ORDER.map((id) => GAMES[id]);
  }

  function tabPatterns(game) {
    const cfg = config(game);
    return Array.isArray(cfg.tabPatterns) && cfg.tabPatterns.length
      ? cfg.tabPatterns.slice()
      : [cfg.tabPattern];
  }

  function isPermanentLeague(game, id) {
    const value = String(id == null ? '' : id).toLowerCase().trim();
    return config(game).permanentLeagues.indexOf(value) !== -1;
  }

  /* Accepts both games' search and exchange URLs on either official site, with
     or without a realm segment, and with the query id in the path or the "q"
     parameter. */
  function parseTradeUrl(url) {
    if (!url) return null;
    try {
      const parsed = new URL(url);
      const site = siteHost(parsed.hostname);
      if (!site) return null;
      const parts = parsed.pathname.split('/').filter(Boolean);
      let game = null;
      let leagueIndex = -1;
      let realm = '';
      if (site === SITE.poe2) {
        /* pathofexile2.com is the separate PoE 2 site:
           /trade/search/poe2/<league>/<id> (the realm segment is part of its URL). */
        if (parts[0] !== 'trade' || (parts[1] !== 'search' && parts[1] !== 'exchange')
          || parts[2] !== 'poe2') return null;
        game = 'poe2';
        realm = 'poe2';
        leagueIndex = 3;
      } else if (parts[0] === 'trade2' && (parts[1] === 'search' || parts[1] === 'exchange')) {
        game = 'poe2';
        realm = 'poe2';
        leagueIndex = 3; /* trade2 / search / poe2 / <league> / <id> */
      } else if (parts[0] === 'trade' && (parts[1] === 'search' || parts[1] === 'exchange')) {
        game = 'poe1';
        realm = 'pc';
        leagueIndex = 2; /* trade / search / <league> / <id> */
        if (parts[2] === 'xbox' || parts[2] === 'sony' || parts[2] === 'pc') {
          realm = parts[2];
          leagueIndex = 3;
        }
      }
      if (!game) return null;
      let queryId = parsed.searchParams.get('q') || '';
      if (!queryId) {
        const tail = parts.slice(leagueIndex + 1).filter((part) => part !== 'live');
        queryId = tail.length ? decodeURIComponent(tail[0]) : '';
      }
      return {
        game,
        site,
        host: parsed.hostname.toLowerCase(),
        origin: parsed.origin,
        realm,
        league: decodeURIComponent(parts[leagueIndex] || ''),
        queryId,
        live: parts.indexOf('live') !== -1 || parsed.searchParams.has('live'),
        url: parsed.href,
      };
    } catch (error) {
      return null;
    }
  }

  function gameFromUrl(url) {
    const info = parseTradeUrl(url);
    return info ? info.game : 'poe2';
  }

  function searchBaseFor(game, site) {
    const version = normalizeGame(game);
    if (site === SITE.poe2 && version === 'poe2') {
      return 'https://pathofexile2.com/trade/search/poe2/';
    }
    const cfg = config(version);
    return 'https://www.pathofexile.com/' + cfg.tradePath + '/search/'
      + (cfg.realm ? cfg.realm + '/' : '');
  }

  function siteSearchBase(game) {
    return searchBaseFor(game, SITE.official);
  }

  /* Builds a search URL. The open trade tab's URL is used as a template when
     available so the shape always matches what the site itself uses. */
  function buildTradeUrl(game, league, queryId, live, templateUrl) {
    const cleanLeague = String(league == null ? '' : league).trim();
    const cleanId = String(queryId == null ? '' : queryId).trim();
    if (!cleanLeague || !cleanId) return '';
    const encodedId = encodeURIComponent(cleanId);
    if (templateUrl) {
      const template = String(templateUrl);
      const info = parseTradeUrl(template);
      /* The template also carries its own league and realm, and only the query id
         is swapped below, so it may only be used for the same game and league. */
      if (info && info.queryId
        && info.game === normalizeGame(game)
        && String(info.league || '').toLowerCase() === cleanLeague.toLowerCase()) {
        const oldEncoded = encodeURIComponent(info.queryId);
        let out = '';
        if (template.indexOf(oldEncoded) !== -1) out = template.split(oldEncoded).join(encodedId);
        else if (template.indexOf(info.queryId) !== -1) out = template.split(info.queryId).join(cleanId);
        if (out) {
          if (live && !/\/live(\/|$|\?|&)/.test(out)) {
            if (/[?&]q=/.test(out)) out += (out.indexOf('?') !== -1 ? '&' : '?') + 'live=1';
            else out = out.replace(/([?&#].*)?$/, '/live$1');
          }
          return out;
        }
      }
    }
    return siteSearchBase(game) + encodeURIComponent(cleanLeague) + '/' + encodedId
      + (live ? '/live' : '');
  }

  function buildLeagueSearchUrl(game, league, pageUrl) {
    const cleanLeague = String(league == null ? '' : league).trim();
    if (!cleanLeague) return '';
    const version = normalizeGame(game);
    const site = siteOf(pageUrl);
    return searchBaseFor(version, site) + encodeURIComponent(cleanLeague);
  }

  function searchApiUrl(game, league) {
    const cfg = config(game);
    return cfg.apiRoot + '/search/' + (cfg.realm ? cfg.realm + '/' : '')
      + encodeURIComponent(String(league == null ? '' : league).trim());
  }

  function fetchApiUrl(game, ids, queryId) {
    const cfg = config(game);
    const list = Array.isArray(ids)
      ? ids.map((id) => encodeURIComponent(String(id))).join(',')
      : encodeURIComponent(String(ids == null ? '' : ids));
    let url = cfg.apiRoot + '/fetch/' + list;
    if (queryId) url += '?query=' + encodeURIComponent(String(queryId));
    return url;
  }

  /*
   * Content-script API URLs. On www.pathofexile.com the page calls the public
   * API anonymously (credentials omitted). pathofexile2.com has its own
   * /api/trade root and expects the page's signed-in cookie session for fetch
   * and search POST; only its data endpoints are public. Background requests
   * keep using the public www roots above with credentials omitted.
   */
  function siteSearchApiUrl(game, league, pageUrl) {
    const version = normalizeGame(game);
    if (siteOf(pageUrl) === SITE.poe2) {
      if (version !== 'poe2') return '';
      return 'https://pathofexile2.com/api/trade/search/poe2/'
        + encodeURIComponent(String(league == null ? '' : league).trim());
    }
    return searchApiUrl(version, league);
  }

  function siteFetchApiUrl(game, ids, queryId, pageUrl) {
    const version = normalizeGame(game);
    if (siteOf(pageUrl) === SITE.poe2) {
      if (version !== 'poe2') return '';
      const list = Array.isArray(ids)
        ? ids.map((id) => encodeURIComponent(String(id))).join(',')
        : encodeURIComponent(String(ids == null ? '' : ids));
      let url = 'https://pathofexile2.com/api/trade/fetch/' + list;
      if (queryId) url += '?query=' + encodeURIComponent(String(queryId));
      url += (url.indexOf('?') === -1 ? '?' : '&') + 'realm=poe2';
      return url;
    }
    return fetchApiUrl(version, ids, queryId);
  }

  function leaguesApiUrl(game) {
    return config(game).apiRoot + '/data/leagues';
  }

  function dataApiUrl(game, kind) {
    return config(game).apiRoot + '/data/' + kind;
  }

  /*
   * The trade site's status filter values, measured on the live site by creating
   * one search per value and reading the label it displays:
   *
   *   available      -> "Instant Buyout and In Person"
   *   securable      -> "Instant Buyout"
   *   online         -> "In Person (Online)"
   *   onlineleague   -> "In Person (Online in League)"
   *   any            -> "Any"
   *
   * The names are the site's own and do not match their labels: `available` is
   * the option that includes in-person trades, `securable` is buyout only.
   */
  const TRADE_STATUS = {
    instantAndInPerson: 'available',
    instant: 'securable',
    online: 'online',
    onlineLeague: 'onlineleague',
    any: 'any',
  };

  const api = {
    GAMES,
    ORDER,
    SITE,
    EMPTY_PROFILE,
    TRADE_STATUS,
    profile,
    normalizeGame,
    config,
    list,
    tabPatterns,
    siteOf,
    isPermanentLeague,
    parseTradeUrl,
    gameFromUrl,
    buildTradeUrl,
    buildLeagueSearchUrl,
    siteSearchBase,
    searchApiUrl,
    siteSearchApiUrl,
    fetchApiUrl,
    siteFetchApiUrl,
    leaguesApiUrl,
    dataApiUrl,
  };

  root.PTC_GAMES = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);