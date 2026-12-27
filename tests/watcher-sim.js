/*
 * Watcher simulation: runs the shipped background worker in a sandbox with a
 * fake browser (storage, alarms, notifications, tabs) and a fake trade api, so
 * the whole cycle can be checked without a single network request:
 *
 *   add -> same price -> price drop -> listing gone -> expired
 *
 *   node tests/watcher-sim.js
 *
 * It exists because of a real bug: the price was compared as display text, and
 * "3 divine" (the trade row) against "3 x Divine" (the api answer) made every
 * new watcher report a price change on its first check.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;

function ok(value, message) {
  if (!value) throw new Error('FAILED: ' + message);
  passed += 1;
  console.log('ok   ' + message);
}

function eq(actual, expected, message) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error('FAILED: ' + message + ' (got ' + JSON.stringify(actual) + ', want ' + JSON.stringify(expected) + ')');
  }
  passed += 1;
  console.log('ok   ' + message);
}

/* ---------------------------------------------------------------- browser */

function createBrowser() {
  const store = {};
  const alarms = new Map();
  const notifications = [];
  const soundRequests = [];
  const state = { fetchMode: 'available', fetchCalls: 0, discordPosts: [], fetchUrls: [], storageWrites: 0 };
  /* Real chrome.storage copies values in and out as JSON. Returning the live
     object would let a handler's local mutation appear "persisted" even when
     the handler never writes it back, hiding lost-write bugs. */
  const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

  const localGet = (keys) => Promise.resolve((() => {
    const out = {};
    if (keys == null) {
      Object.keys(store).forEach((key) => { out[key] = clone(store[key]); });
      return out;
    }
    const list = typeof keys === 'string' ? [keys] : (Array.isArray(keys) ? keys : Object.keys(keys));
    list.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(store, key)) out[key] = clone(store[key]);
      else if (keys && typeof keys === 'object' && !Array.isArray(keys)) out[key] = clone(keys[key]);
    });
    return out;
  })());

  const messageListeners = [];
  const chrome = {
    runtime: {
      id: 'sandbox',
      lastError: null,
      onMessage: { addListener: (fn) => messageListeners.push(fn) },
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onSuspend: { addListener() {} },
      sendMessage: (msg, cb) => {
        if (msg && msg.target === 'ptc-offscreen') soundRequests.push(msg.type);
        if (cb) cb({ ok: true });
        return Promise.resolve({ ok: true });
      },
      getContexts: () => Promise.resolve([]),
      getURL: (p) => 'chrome-extension://sandbox/' + p,
    },
    storage: {
      local: {
        get: localGet,
        set: (obj) => {
          state.storageWrites += 1;
          Object.keys(obj).forEach((key) => { store[key] = clone(obj[key]); });
          return Promise.resolve();
        },
      },
      sync: { get: () => Promise.resolve({}), set: () => Promise.resolve() },
      onChanged: { addListener() {} },
    },
    alarms: {
      create: (name, info) => { alarms.set(name, info); },
      get: (name) => Promise.resolve(alarms.get(name) ? { name, ...alarms.get(name) } : undefined),
      clear: (name) => { alarms.delete(name); return Promise.resolve(true); },
      onAlarm: { addListener() {} },
    },
    action: {
      setBadgeText: () => Promise.resolve(),
      setBadgeBackgroundColor: () => Promise.resolve(),
      setTitle: () => Promise.resolve(),
    },
    notifications: {
      create: (id, options) => {
        notifications.push({ id, title: options && options.title });
        return Promise.resolve(id);
      },
      onClicked: { addListener() {} },
    },
    tabs: {
      query: () => Promise.resolve([]),
      create: () => Promise.resolve({ id: 1 }),
      remove: () => Promise.resolve(),
      sendMessage: () => Promise.resolve(null),
      onRemoved: { addListener() {} },
      onUpdated: { addListener() {} },
    },
    permissions: { contains: () => Promise.resolve(true), request: () => Promise.resolve(true) },
    offscreen: { createDocument: (options) => Promise.resolve(options) },
    sidePanel: { setPanelBehavior: () => Promise.resolve() },
    scripting: { executeScript: () => Promise.resolve([]) },
    windows: { getCurrent: () => Promise.resolve({ id: 1 }) },
  };

  const listing = (price, id) => ({
    result: [{
      id: id || 'listing-1',
      item: { name: 'Skull Song', baseType: 'Sacred Focus', frameType: 2, ilvl: 82 },
      listing: {
        price: price ? { amount: price, currency: 'divine' } : undefined,
        account: { name: 'Numaru5', lastCharacterName: 'Numaru5' },
        whisper: 'hi',
        whisper_token: 'tok',
      },
    }],
  });

  const fetch = async (url, options) => {
    state.fetchCalls += 1;
    state.fetchUrls.push(String(url));
    if (String(url).includes('discord.com/api/webhooks')) {
      state.discordPosts.push(JSON.parse((options && options.body) || '{}'));
      return { ok: true, status: 204, json: async () => ({}), text: async () => '' };
    }
    if (!String(url).includes('/api/trade')) {
      return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    }
    if (state.fetchMode === 'sold') return { ok: true, status: 200, json: async () => ({ result: [] }) };
    const price = state.fetchMode === 'cheaper' ? 2 : state.fetchMode === 'cheap' ? 30 : 3;
    const fetched = /\/fetch\/([^?]+)/.exec(String(url));
    const ids = fetched ? decodeURIComponent(fetched[1]).split(',').filter(Boolean) : [];
    return { ok: true, status: 200, json: async () => listing(price, ids[0]) };
  };

  const sandbox = {
    chrome, console, fetch, setTimeout, clearTimeout, setInterval, clearInterval,
    AbortController, TextEncoder, TextDecoder, URL, URLSearchParams, atob, btoa,
    crypto: { randomUUID: () => 'uuid-' + Math.random().toString(16).slice(2) },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of ['ptc-games.js', 'ptc-poe1.js', 'ptc-poe2.js', 'ptc-settings.js', 'ptc-modtext.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  }
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'), sandbox, { filename: 'background.js' });

  return {
    store,
    alarms,
    notifications,
    soundRequests,
    state,
    run: (code) => vm.runInContext(code, sandbox),
    dispatch: (message, sender) => new Promise((resolve) => {
      const listener = messageListeners[0];
      if (!listener) { resolve(null); return; }
      listener(message, sender || {}, resolve);
    }),
  };
}

/* ------------------------------------------------------------------- test */

(async () => {
  const browser = createBrowser();
  await new Promise((resolve) => setTimeout(resolve, 300));
  const { run, store, alarms, notifications, state, soundRequests } = browser;
  const watcher = () => (store.watchedItems || [])[0] || {};

  const record = {
    itemId: 'listing-1', game: 'poe2', league: 'Forbidden Rites', queryId: 'H4sIAAAA',
    name: 'Skull Song - Sacred Focus', priceText: '3 divine', priceAmount: 3, priceCurrency: 'divine',
    account: 'Numaru5', ign: 'Numaru5', whisper: 'hi', whisperToken: 'tok',
    item: { name: 'Skull Song', baseType: 'Sacred Focus', frameType: 2, ilvl: 82 },
  };

  const added = await run('handleWatchAdd(' + JSON.stringify(record) + ')');
  ok(added && added.ok, 'the watcher is added');
  eq((store.watchedItems || []).length, 1, 'it is stored');
  ok(alarms.has('ptc-watch-check'), 'the check alarm is scheduled');
  eq(alarms.get('ptc-watch-check').periodInMinutes, 5, 'the alarm follows the watcher interval');

  notifications.length = 0;
  state.fetchMode = 'available';
  const first = await run('checkWatchers(true)');
  eq(first.checked, 1, 'one watcher is checked');
  eq(state.fetchCalls, 1, 'one request per watcher');
  eq(watcher().status, 'available', 'the same price is not a price change');
  eq(watcher().previousPriceText, '', 'no previous price is invented');
  eq(notifications.length, 0, 'no alert without a change');
  eq(soundRequests.length, 0, 'and no sound either');
  ok(!!watcher().lastChecked, 'the check time is recorded');

  notifications.length = 0;
  state.fetchMode = 'cheaper';
  await run('checkWatchers(true)');
  eq(watcher().status, 'price-changed', 'a cheaper listing is a price change');
  eq(watcher().previousPriceText, '3 x Divine', 'the old price is kept');
  eq(watcher().priceText, '2 x Divine', 'the new price is stored');
  eq(notifications.map((n) => n.title), ['Watched item price changed'], 'the user is told once');
  eq(soundRequests, ['ptc:sound'], 'and a sound is played');
  soundRequests.length = 0;

  notifications.length = 0;
  state.fetchMode = 'sold';
  await run('checkWatchers(true)');
  eq(watcher().status, 'sold', 'a listing that is gone is marked sold');
  eq(notifications.map((n) => n.title), ['Watched item sold or removed'], 'the user is told');
  notifications.length = 0;
  await run('checkWatchers(true)');
  eq(notifications.length, 0, 'the sold alert is not repeated');

  const expired = store.watchedItems.map((entry) => ({ ...entry, expiresAt: Date.now() - 1000 }));
  await run('chrome.storage.local.set({ watchedItems: ' + JSON.stringify(expired) + ' })');
  notifications.length = 0;
  state.fetchUrls.length = 0;
  await run('checkWatchers(true)');
  eq(watcher().status, 'expired', 'an expired watcher stops');
  eq(watcher().enabled, false, 'and is switched off on disk, not only in the check snapshot');
  eq(notifications.map((n) => n.title), ['Watcher expired'], 'the user is told');
  eq(state.fetchUrls.length, 0, 'and no trade request is spent on the expired watcher');
  ok(!alarms.has('ptc-watch-check'), 'the last watcher expiring clears the alarm');
  state.fetchUrls.length = 0;
  await run('checkWatchers(true)');
  eq(state.fetchUrls.length, 0, 'the expired watcher is not checked again');
  eq(notifications.length, 1, 'and its expiry is not announced twice');

  /* A watcher already marked expired by an older version could still be
     enabled: it must be switched off without a second announcement. */
  await run('chrome.storage.local.set({ watchedItems: ' + JSON.stringify([{
    ...record,
    id: 'w-legacy', itemId: 'legacy-item', name: 'Legacy expired',
    status: 'expired', enabled: true, expiresAt: Date.now() - 1000,
  }]) + ' })');
  notifications.length = 0;
  state.fetchUrls.length = 0;
  await run('checkWatchers(true)');
  eq(watcher().enabled, false, 'a legacy expired watcher is switched off too');
  eq(watcher().status, 'expired', 'and stays expired');
  eq(notifications.length, 0, 'without announcing the expiry again');
  eq(state.fetchUrls.length, 0, 'and without a trade request');
  ok(!alarms.has('ptc-watch-check'), 'and no alarm is left behind');

  /* A check must never write its snapshot's "enabled" over a user's pause. */
  await run('chrome.storage.local.set({ watchedItems: ' + JSON.stringify([{
    ...record,
    id: 'w-paused', itemId: 'paused-item', name: 'Paused', status: 'available', enabled: false,
  }]) + ' })');
  await run('saveWatchResults([{ id: "w-paused", itemId: "paused-item", enabled: true, status: "available", lastChecked: 1 }])');
  eq(watcher().enabled, false, 'a check never re-enables a watcher the user paused');

  /* A search watch costs a search plus a fetch per cycle, so it has a floor of
     fifteen minutes even when the item watchers are set to one. */
  const searchWatch = (lastChecked) => JSON.stringify([{
    id: 'sw1', name: 'watch', enabled: true, game: 'poe2', league: 'Forbidden Rites',
    queryId: 'not-a-query', lastChecked, seen: { a: 1 }, notified: {},
  }]);
  await run('chrome.storage.local.set({ ptcSearchWatches: ' + searchWatch(Date.now() - 10 * 60000) + ' })');
  const early = await run('checkSearchWatches(false)');
  eq(early.checked, 0, 'a watched search is not checked again before 15 minutes');
  await run('chrome.storage.local.set({ ptcSearchWatches: ' + searchWatch(Date.now() - 20 * 60000) + ' })');
  const due = await run('checkSearchWatches(false)');
  eq(due.checked, 1, 'after 15 minutes it is checked');

  /* ---- search watches stay per game and a maximum price fails closed ---- */
  await run('chrome.storage.local.set({ ptcSearchWatches: [] })');
  const swPoe1 = await run('handleSearchWatchAdd(' + JSON.stringify({
    id: 'sw-poe1', name: 'PoE1 watch', game: 'poe1', league: 'Standard',
    queryId: 'shared-query', filters: {}, maxPrice: 0, enabled: true,
  }) + ')');
  eq(swPoe1.count, 1, 'a PoE 1 search watch is saved');
  const swPoe2 = await run('handleSearchWatchAdd(' + JSON.stringify({
    id: 'sw-poe2', name: 'PoE2 watch', game: 'poe2', league: 'Standard',
    queryId: 'shared-query', filters: {}, maxPrice: 0, enabled: true,
  }) + ')');
  eq(swPoe2.count, 2, 'the same query id in the other game is a separate watch, not a replacement');
  eq((store.ptcSearchWatches || []).map((entry) => entry.game + ':' + entry.name).sort(),
    ['poe1:PoE1 watch', 'poe2:PoE2 watch'], 'both games keep their own search watch');
  const swSameGame = await run('handleSearchWatchAdd(' + JSON.stringify({
    name: 'PoE1 watch renamed', game: 'poe1', league: 'standard',
    queryId: 'shared-query', filters: {}, maxPrice: 0, enabled: true,
  }) + ')');
  eq(swSameGame.count, 2, 'the same query in the same game still replaces its watch');
  eq(((store.ptcSearchWatches || []).find((entry) => entry.game === 'poe1') || {}).name,
    'PoE1 watch renamed', 'and the replaced watch is the PoE 1 one');
  await run('chrome.storage.local.set({ ptcSearchWatches: '
    + JSON.stringify((store.ptcSearchWatches || []).filter((entry) => entry.game === 'poe1')) + ' })');

  const swSender = { id: 'sandbox', url: 'https://www.pathofexile.com/trade2/search/poe2/Standard/shared-query' };
  const swListing = (payload) => browser.dispatch({ type: 'ptc:searchwatch:listing', payload }, swSender);
  const swCrossGame = await swListing({
    game: 'poe2', league: 'Standard', queryId: 'shared-query', id: 'cross-game-1',
    name: 'PoE 2 listing', priceText: '1 divine', account: 'seller',
  });
  eq(swCrossGame && swCrossGame.matched, 0, 'a PoE 2 listing does not match the PoE 1 watch with the same query id');
  const swOwnGame = await swListing({
    game: 'poe1', league: 'Standard', queryId: 'shared-query', id: 'cross-game-2',
    name: 'PoE 1 listing', priceText: '1 divine', account: 'seller',
  });
  eq(swOwnGame && swOwnGame.matched, 1, 'the PoE 1 listing matches its own game watch');

  const swPrices = {
    'poe2:standard': {
      game: 'poe2', league: 'Standard', primary: 'divine',
      rates: { divine: 1, chaos: 0.5 }, names: {}, fetchedAt: Date.now(),
    },
  };
  await run('chrome.storage.local.set({ ptcPriceCache: ' + JSON.stringify(swPrices)
    + ', ptcSearchWatches: ' + JSON.stringify([{
      id: 'sw-max', name: 'Cheap only', game: 'poe2', league: 'Standard',
      queryId: 'max-query', filters: {}, maxPrice: 1, enabled: true, seen: {}, notified: {},
    }]) + ' })');
  let swCase = 0;
  const swMatches = async (priceText) => {
    swCase += 1;
    const response = await swListing({
      game: 'poe2', league: 'Standard', queryId: 'max-query', id: 'price-' + swCase,
      name: 'Priced item', priceText, account: 'seller',
    });
    return response && response.matched;
  };
  eq(await swMatches('2 divine'), 0, 'a listing above the maximum price is ignored');
  eq(await swMatches('2 x Divine'), 0, 'the "x" price spelling is parsed for the maximum check too');
  eq(await swMatches('1 divine'), 1, 'a listing exactly at the maximum price matches');
  eq(await swMatches('Asking Price: 1 divine'), 1, 'the pathofexile2.com asking-price label is parsed');
  eq(await swMatches('Asking Price: 2 divine'), 0, 'an asking price above the maximum is still ignored');
  eq(await swMatches('0.5 divine'), 1, 'a listing below the maximum price matches');
  eq(await swMatches('1 chaos'), 1, 'a cheaper currency converts through the cached rates');
  eq(await swMatches('offer only'), 0, 'an unreadable price fails closed when a maximum is set');
  eq(await swMatches('50 foo'), 0, 'an unknown currency fails closed when a maximum is set');
  await run('chrome.storage.local.set({ ptcPriceCache: {} })');
  const swFetchBefore = state.fetchCalls;
  eq(await swMatches('1 divine'), 0, 'without rates a maximum-price watch fails closed instead of announcing');
  eq(state.fetchCalls - swFetchBefore, 1, 'and it asked for the rates once before deciding');
  await run('chrome.storage.local.set({ ptcSearchWatches: [], ptcPriceCache: {} })');

  /* ---- target price ---- */
  const cache = {
    'poe2:forbidden rites': {
      game: 'poe2', league: 'Forbidden Rites', primary: 'divine',
      rates: { divine: 1, chaos: 0.6 }, names: {}, fetchedAt: Date.now(),
    },
  };
  const withTarget = (target) => ({
    ...record,
    itemId: 'listing-2',
    priceText: '45 x Divine',
    priceAmount: 45,
    priceCurrency: 'divine',
    targetPrice: target,
    targetCurrency: 'divine',
  });
  const fresh = async (target) => {
    await run('chrome.storage.local.set({ ptcPriceCache: ' + JSON.stringify(cache) + ', watchedItems: [] })');
    await run('handleWatchAdd(' + JSON.stringify(withTarget(target)) + ')');
    state.fetchMode = 'cheap'; /* the listing is back at 30 divine */
    notifications.length = 0;
    await run('checkWatchers(true)');
    return watcher();
  };

  const reached = await fresh(40);
  eq(reached.targetReached, true, 'a listing below the target flips the flag');
  eq(reached.status, 'target-reached', 'and the status says so');
  eq(reached.priceText, '30 x Divine', 'the new price is stored');
  ok(notifications.some((n) => n.title === 'Target price reached'), 'the user is told the target was reached');

  const notReached = await fresh(20);
  eq(notReached.targetReached, false, 'a target below the listing price is not reached');
  ok(!notifications.some((n) => n.title === 'Target price reached'), 'and nothing is announced');

  /* "Delete all saved items" belongs to the Items list, so the gear imported
     from build codes - which lives in PoB Builds - has to survive it. */
  await run('chrome.storage.local.set({ savedItems: ' + JSON.stringify([
    { id: 'listing-a', game: 'poe2', targetOf: '', item: { name: 'Listing' } },
    { id: 'imported-b', game: 'poe2', targetOf: 'col_1', item: { name: 'Imported' } },
  ]) + ' })');
  const cleared = await run('handleClear("poe2", { keepImported: true })');
  eq(cleared.count, 1, 'deleting the saved items keeps the imported gear');
  eq((store.savedItems || []).map((rec) => rec.id), ['imported-b'], 'only the saved listing was deleted');

  const clearedAll = await run('handleClear("poe2", {})');
  eq(clearedAll.count, 0, 'without the flag everything of that game goes');

  /* ---- the build export to Discord ---- */
  const discordSettings = { discordWebhook: 'https://discord.com/api/webhooks/123/abc' };
  const collection = [{ id: 'col_1', name: 'Minion build', game: 'poe2', ascendancy: { ascendancy: 'Infernalist' } }];
  const gearItems = [
    { id: 'g1', game: 'poe2', targetOf: 'col_1', item: { name: 'The Dark Defiler', typeLine: 'Sacred Focus', frameType: 3, ilvl: 84, explicitMods: ['+2 to Level of all Minion Skills', '+80 to maximum Energy Shield'] } },
    { id: 'g2', game: 'poe2', targetOf: 'col_1', item: { name: '', typeLine: 'Expert Keth Raiment', baseType: 'Expert Keth Raiment', frameType: 2, ilvl: 80, explicitMods: ['+90 to maximum Life'] } },
  ];
  await run('chrome.storage.local.set({ ptcSettings: ' + JSON.stringify(discordSettings)
    + ', collections: ' + JSON.stringify(collection)
    + ', savedItems: ' + JSON.stringify(gearItems) + ' })');
  state.discordPosts.length = 0;
  const sentBuild = await run('handleBuildDiscord("col_1")');
  ok(sentBuild && sentBuild.ok, 'the build is sent to Discord' + (sentBuild && sentBuild.error ? ' [' + sentBuild.error + ']' : ''));
  eq(sentBuild.items, 2, 'both items are in the message');
  eq(state.discordPosts.length, 1, 'two items fit in one message');
  const embed = ((state.discordPosts[0] || {}).embeds || [])[0] || {};
  eq(embed.title, 'Minion build', 'the build name is the title');
  eq(embed.author && embed.author.name, 'Infernalist', 'the ascendancy sits above it');
  eq((embed.fields || []).map((field) => field.name), ['The Dark Defiler — Sacred Focus', 'Expert Keth Raiment'], 'one field per item, name and base');
  ok(/\+2 to Level of all Minion Skills/.test(embed.fields[0].value), 'the rolls are in the field');
  ok(/ilvl 84/.test(embed.fields[0].value), 'and the item level');

  await run('chrome.storage.local.set({ ptcSettings: {} })');
  const noHook = await run('handleBuildDiscord("col_1")');
  ok(noHook && !noHook.ok && /Settings/.test(noHook.error), 'without a webhook the user is told where to add it');

  /* The trade page's "Send to Discord" button goes through the same router. */
  await run('chrome.storage.local.set({ ptcSettings: ' + JSON.stringify(discordSettings) + ' })');
  state.discordPosts.length = 0;
  const itemSent = await browser.dispatch({
    type: 'ptc:discord:send',
    title: 'Gloom March',
    message: '**Gloom March** - Sekhema Sandals',
  });
  ok(itemSent && itemSent.ok, 'a single item can be sent to Discord from the trade page');
  eq(state.discordPosts.length, 1, 'one request reached the webhook');

  /* A corrupted item gets the red bar in Discord, not the gold one. */
  state.discordPosts.length = 0;
  await browser.dispatch({
    type: 'ptc:discord:send',
    title: 'Gloom March',
    message: '**Gloom March** - Sekhema Sandals',
    corrupted: true,
  });
  const corruptEmbed = ((state.discordPosts[0] || {}).embeds || [])[0] || {};
  eq(corruptEmbed.color, 0xb0413a, 'a corrupted item colours the Discord embed red');

  /* A trade page sender (https url) may only use the twelve content script
     types; settings/restore/sync style messages are refused at the router. */
  const pageSender = { id: 'sandbox', url: 'https://www.pathofexile.com/trade2/Standard/abc', tab: { id: 7 } };
  const blockedSettings = await browser.dispatch({
    type: 'ptc:settings:set',
    settings: { discordWebhook: 'https://discord.com/api/webhooks/evil' },
  }, pageSender);
  ok(blockedSettings && !blockedSettings.ok && /not available from the trade page/.test(blockedSettings.error),
    'a trade page sender cannot change settings');
  const blockedSync = await browser.dispatch({ type: 'ptc:sync:pull' }, pageSender);
  ok(blockedSync && !blockedSync.ok && /not available from the trade page/.test(blockedSync.error),
    'and cannot pull sync data either');
  state.discordPosts.length = 0;
  const pageDiscord = await browser.dispatch({
    type: 'ptc:discord:send',
    title: 'Gloom March',
    message: '**Gloom March** - Sekhema Sandals',
  }, pageSender);
  ok(pageDiscord && pageDiscord.ok, 'the trade page Discord button still works from a page sender');

  /* Deleting a build takes its imported gear with it and frees the saved
     listing that was assigned to it. */
  await run('chrome.storage.local.set({ collections: ' + JSON.stringify([{ id: 'col_1', name: 'Minion build', game: 'poe2' }])
    + ', savedItems: ' + JSON.stringify([
      { id: 'imp-x', game: 'poe2', targetOf: 'col_1', item: { name: 'Imported' } },
      { id: 'saved-x', game: 'poe2', collectionId: 'col_1', item: { name: 'Saved' } },
      { id: 'other', game: 'poe2', item: { name: 'Other' } },
    ]) + ' })');
  const deleted = await run('handleCollectionDelete("col_1")');
  eq(deleted.removed, 1, 'deleting a build removes its imported gear');
  eq(deleted.moved, 1, 'and frees the saved listing assigned to it');
  eq((store.savedItems || []).length, 2, 'the other items stay');
  ok((store.savedItems || []).every((rec) => rec.targetOf !== 'col_1'), 'no item keeps the deleted build');
  ok((store.savedItems || []).some((rec) => rec.id === 'saved-x' && rec.collectionId === ''), 'the saved listing is unsorted');

  /* ---- 5. one-time flags reset when the situation changes ---- */
  const currentWatcher = (itemId) => (store.watchedItems || []).find((entry) => entry.itemId === itemId) || {};
  const cycleRecord = { ...record, itemId: 'cycle-1', name: 'Cycle item' };
  await run('chrome.storage.local.set({ watchedItems: [], ptcPriceCache: {} })');
  await run('handleWatchAdd(' + JSON.stringify(cycleRecord) + ')');
  state.fetchMode = 'sold';
  notifications.length = 0;
  await run('checkWatchers(true)');
  eq(currentWatcher('cycle-1').status, 'sold', 'the listing is sold');
  eq(currentWatcher('cycle-1').notifiedSold, true, 'and the sale is announced once');

  state.fetchMode = 'available';
  await run('checkWatchers(true)');
  eq(currentWatcher('cycle-1').notifiedSold, false, 'a relisted item can announce a sale again');
  state.fetchMode = 'sold';
  notifications.length = 0;
  await run('checkWatchers(true)');
  ok(notifications.some((entry) => entry.title === 'Watched item sold or removed'),
    'the second disappearance is announced too');

  /* target reached, price goes back above it, the next drop alerts again */
  const targetRecord = {
    ...record,
    itemId: 'target-2',
    name: 'Target item',
    priceText: '3 x Divine',
    priceAmount: 3,
    priceCurrency: 'divine',
    targetPrice: 2.5,
    targetCurrency: 'divine',
  };
  await run('chrome.storage.local.set({ watchedItems: [], ptcPriceCache: ' + JSON.stringify(cache) + ' })');
  await run('handleWatchAdd(' + JSON.stringify(targetRecord) + ')');
  state.fetchMode = 'cheaper';
  await run('checkWatchers(true)');
  eq(currentWatcher('target-2').targetReached, true, 'the target is reached on the cheap listing');
  state.fetchMode = 'available';
  await run('checkWatchers(true)');
  eq(currentWatcher('target-2').targetReached, false, 'a price back above the target re-arms it');
  state.fetchMode = 'cheaper';
  notifications.length = 0;
  await run('checkWatchers(true)');
  ok(notifications.some((entry) => entry.title === 'Target price reached'),
    'the next drop reaches the target again');

  /* ---- 9. a disappearance does not tick a build goal ---- */
  await run('chrome.storage.local.set({ collections: ' + JSON.stringify([{
    id: 'gc1', name: 'Build', game: 'poe2', goals: [{ id: 'g1', name: 'Target item', done: false }],
  }]) + ' })');
  state.fetchMode = 'sold';
  await run('checkWatchers(true)');
  eq((store.collections[0].goals || [])[0].done, false,
    'a listing that disappears never checks a goal off');

  /* ---- 3. with more than twenty watchers, the oldest go first ---- */
  const many = [];
  for (let i = 1; i <= 25; i += 1) {
    many.push({
      id: 'mw' + i, itemId: 'item-' + i, game: 'poe2', league: 'Forbidden Rites',
      queryId: 'H4sIAAAA', name: 'Item ' + i, priceText: '3 x Divine', priceAmount: 3,
      priceCurrency: 'divine', status: 'available', enabled: true,
      lastChecked: Date.now() - (26 - i) * 60000,
      item: { name: 'Item ' + i, typeLine: 'Sacred Focus', frameType: 2, ilvl: 80 },
    });
  }
  await run('chrome.storage.local.set({ watchedItems: ' + JSON.stringify(many) + ', ptcPriceCache: {} })');
  state.fetchUrls.length = 0;
  state.fetchMode = 'available';
  await run('checkWatchers(true)');
  const fetchedIds = state.fetchUrls
    .map((url) => { const hit = /\/fetch\/([^?]+)/.exec(url); return hit ? decodeURIComponent(hit[1]).split(',')[0] : ''; })
    .filter(Boolean);
  eq(fetchedIds.length, 20, 'the tick still checks at most twenty listings');
  eq(fetchedIds.join('|'), many.slice(0, 20).map((entry) => entry.itemId).join('|'),
    'and it takes the twenty with the oldest lastChecked');

  /* ---- 4. search watches are saved as each one is checked ---- */
  await run('chrome.storage.local.set({ ptcSearchWatches: ' + JSON.stringify([
    { id: 'sw-a', game: 'poe2', league: 'Forbidden Rites', queryId: 'H4sIAAAA', enabled: true, seen: {}, lastChecked: 0 },
    { id: 'sw-b', game: 'poe2', league: 'Forbidden Rites', queryId: 'H4sIAAAA', enabled: true, seen: {}, lastChecked: 0 },
  ]) + ' })');
  state.storageWrites = 0;
  await run('checkSearchWatches(true)');
  ok(state.storageWrites >= 2, 'the search-watch state is written during the loop, not only at the end');

  /* ---- 6. the rate-limit headers are read, longest wait wins ---- */
  const headerWait = (headers) => run('rateLimitWaitFromHeaders({ get: function (name) { var h = '
    + JSON.stringify(headers) + '; return h[name] || null; } })');
  eq(await headerWait({ 'x-rate-limit-ip': '8:10:60', 'x-rate-limit-ip-state': '8:10:0' }), 10000,
    'a full window waits the window');
  eq(await headerWait({ 'x-rate-limit-ip': '8:10:60', 'x-rate-limit-ip-state': '7:10:0' }), 2000,
    'one slot left slows the next request down');
  eq(await headerWait({ 'retry-after': '5' }), 5000, 'Retry-After is read');
  eq(await headerWait({
    'x-rate-limit-ip': '8:10:60,15:60:120',
    'x-rate-limit-ip-state': '7:10:0,15:60:0',
    'retry-after': '3',
  }), 60000, 'the longest signal wins: the minute window is full');

  /* ---- 8. a restored build is sanitized, icons only from the databases ---- */
  const cleaned = await run('sanitizeCollection(' + JSON.stringify({
    id: 'c9',
    name: '  My Build ',
    game: 'poe1',
    ascendancy: { ascendancy: 'Witch', ascendancyClass: 'Witch', ascendancyIcon: 'https://evil.example/a.png' },
    goals: [{ id: 'g', name: 'Goal', done: true }, { id: 'x' }],
    gear: [{ baseType: 'Vaal Regalia', stats: { life: 80 }, slot: 'Body Armour' }],
    notes: 'hi',
  }) + ')');
  eq(cleaned.name, 'My Build', 'the build name is trimmed');
  eq(cleaned.ascendancy.ascendancyIcon, '', 'an icon from anywhere else is dropped');
  eq(cleaned.goals.length, 1, 'nameless goals are dropped');
  eq(cleaned.gear.length, 1, 'gear is kept and cleaned');
  const goodIcon = await run('sanitizeCollection(' + JSON.stringify({
    id: 'c10', name: 'B', game: 'poe2',
    ascendancy: { ascendancy: 'Witch', ascendancyIcon: 'https://cdn.poe2db.tw/x.webp' },
  }) + ')');
  eq(goodIcon.ascendancy.ascendancyIcon, 'https://cdn.poe2db.tw/x.webp', 'the item database icon is kept');

  /* ---- the two games stay apart when an item is assigned or imported ---- */
  const restored = await run('sanitizeRecord(' + JSON.stringify({
    id: 'restored-1', item: { name: 'Old item' },
    sourceUrl: 'https://www.pathofexile.com/trade/search/Standard/q1',
  }) + ')');
  eq(restored.game, 'poe1', 'a restored record without a game takes it from its source page');

  await run('chrome.storage.local.set({ collections: ' + JSON.stringify([
    { id: 'c-poe1', name: 'PoE 1 build', game: 'poe1' },
    { id: 'c-poe2', name: 'PoE 2 build', game: 'poe2' },
  ]) + ', savedItems: ' + JSON.stringify([
    { id: 'item-poe1', game: 'poe1', collectionId: '', item: { name: 'PoE 1 item' } },
    { id: 'item-poe2', game: 'poe2', collectionId: '', item: { name: 'PoE 2 item' } },
  ]) + ' })');
  const crossMove = await run('handleItemMove("item-poe1", "c-poe2")');
  ok(!crossMove.ok && /other game/.test(crossMove.error), 'a PoE 1 item is not moved into a PoE 2 build');
  eq((store.savedItems.find((entry) => entry.id === 'item-poe1') || {}).collectionId || '', '',
    'and the refused move leaves the item unsorted');
  const sameMove = await run('handleItemMove("item-poe1", "c-poe1")');
  ok(sameMove.ok, 'the same item can be moved into a PoE 1 build');
  eq((store.savedItems.find((entry) => entry.id === 'item-poe1') || {}).collectionId, 'c-poe1',
    'and it lands there');

  const badImport = await run('handleTargetImport(' + JSON.stringify({
    collectionId: 'c-poe2', game: 'poe1', league: 'Standard',
    items: [{ id: 'gear-poe1', item: { typeLine: 'PoE 1 gear' } }],
  }) + ')');
  ok(!badImport.ok && /other game/.test(badImport.error), 'PoE 1 gear is not imported into a PoE 2 build');
  ok(!(store.savedItems || []).some((entry) => entry.id === 'gear-poe1'), 'and nothing is saved from that import');
  const goodImport = await run('handleTargetImport(' + JSON.stringify({
    collectionId: 'c-poe1', game: 'poe1', league: 'Standard',
    items: [{ id: 'gear-poe1', item: { typeLine: 'PoE 1 gear' } }],
  }) + ')');
  ok(goodImport.ok && goodImport.saved === 1, 'the same gear imports into a PoE 1 build');
  eq((store.savedItems.find((entry) => entry.id === 'gear-poe1') || {}).targetOf, 'c-poe1',
    'as gear of that build');

  /* ---- storage bounds: records, folders and sync metadata stay capped ---- */
  const deepValue = { a: { b: { c: { d: { e: { f: { g: { h: 'too deep' } } } } } } } };
  const boundedRecord = await run('sanitizeRecord(' + JSON.stringify({
    id: 'bounded-1',
    item: {
      name: 'X',
      explicitMods: Array.from({ length: 1500 }, (_, i) => 'm' + i),
      deep: deepValue,
    },
    listing: { price: { amount: 1 } },
  }) + ')');
  eq(boundedRecord.item.explicitMods.length, 1000, 'a nested array is cut at the bound');
  eq(boundedRecord.item.deep.a.b.c.d.e.f.g, null, 'and a nested object past the depth bound is dropped');
  const boundedWatch = await run('sanitizeSearchWatch(' + JSON.stringify({
    queryId: 'q',
    seen: Object.fromEntries(Array.from({ length: 700 }, (_, i) => ['id' + i, i])),
    notified: Object.fromEntries(Array.from({ length: 250 }, (_, i) => ['n' + i, i])),
    filters: { tags: Array.from({ length: 1005 }, (_, i) => i) },
  }) + ')');
  eq(Object.keys(boundedWatch.seen).length, 600, 'a seen map is cut to 600 entries');
  eq(Object.keys(boundedWatch.notified).length, 200, 'a notified map is cut to 200 entries');
  eq(boundedWatch.filters.tags.length, 1000, 'and filter arrays are bounded too');

  const duplicateFolders = [{ id: 'dup-root', name: 'Root', parentId: '', game: 'poe2', order: 0 },
    { id: 'dup-child', name: 'Child', parentId: 'dup-root', game: 'poe2', order: 0 }];
  for (let i = 2; i < 499; i += 1) {
    duplicateFolders.push({ id: 'f' + i, name: 'F' + i, parentId: '', game: 'poe2', order: i });
  }
  await run('chrome.storage.local.set({ bookmarkFolders: ' + JSON.stringify(duplicateFolders)
    + ', bookmarks: [] })');
  const dupFolders = await run('handleFolderDuplicate("dup-root")');
  ok(!dupFolders.ok, 'duplicating a subtree that would pass the folder cap is refused');
  eq((store.bookmarkFolders || []).length, 499, 'and nothing is written');

  const manyBookmarks = [{ id: 'bm-root', folderId: 'dup-root', game: 'poe2', queryId: 'q0', league: 'Standard' }];
  for (let i = 1; i < 2000; i += 1) {
    manyBookmarks.push({ id: 'bm' + i, folderId: '', game: 'poe2', queryId: 'q' + i, league: 'Standard' });
  }
  await run('chrome.storage.local.set({ bookmarkFolders: [{ id: "dup-root", name: "Root", parentId: "", game: "poe2" }], bookmarks: '
    + JSON.stringify(manyBookmarks) + ' })');
  const dupBookmarks = await run('handleFolderDuplicate("dup-root")');
  ok(!dupBookmarks.ok, 'and so is a duplicate that would pass the bookmark cap');
  eq((store.bookmarks || []).length, 2000, 'with the bookmarks also untouched');

  const legacyLines = [];
  for (let i = 0; i < 505; i += 1) {
    legacyLines.push('[LegacyFolder' + i + '] Item' + i
      + ' https://www.pathofexile.com/trade/search/Standard/legacy' + i);
  }
  await run('chrome.storage.local.set({ bookmarkFolders: [], bookmarks: [] })');
  const legacy = await run('handleLegacyImport(' + JSON.stringify(legacyLines.join('\n')) + ')');
  ok(legacy.ok, 'the legacy text import still works');
  eq((store.bookmarkFolders || []).length, 500, 'but it stops creating folders at the cap');
  eq((store.bookmarks || []).length, 505, 'and keeps the bookmarks at the root');

  const restoredMulti = await run('restorePayload({ multiLive: Array.from({ length: 60 }, (_, i) => ('
    + '{ id: "ml" + i, game: "poe2", league: "Standard", queryId: "q" + i })) })');
  ok(restoredMulti.ok, 'a restore with live searches works');
  eq((store.multiLive || []).length, 50, 'and the live searches are cut to the cap');

  /* A payload past the real 102400-byte sync quota is refused before any
     write, with the size in the message instead of the generic quota error. */
  await run('chrome.storage.local.set({ ptcSettings: { syncEnabled: true }, bookmarkFolders: [], bookmarks: '
    + JSON.stringify(Array.from({ length: 800 }, (_, i) => ({
      id: 'big' + i, folderId: '', game: 'poe2', league: 'Standard', queryId: 'q' + i,
      searchUrl: 'https://www.pathofexile.com/trade2/Standard/' + 'x'.repeat(180),
    }))) + ' })');
  const oversizedPush = await run('pushSync()');
  ok(!oversizedPush.ok && /too large/.test(oversizedPush.error),
    'an oversized sync payload is refused with a clear size message');

  await run('chrome.storage.sync.get = async () => ({ ptcSyncMeta: { chunks: 999999999, size: 1 } })');
  const pulledBad = await run('pullSync()');
  ok(!pulledBad.ok, 'a corrupt sync meta with an absurd chunk count is refused');
  const syncPayload = {
    app: 'ptc-sync', version: 3,
    folders: Array.from({ length: 510 }, (_, i) => ({ id: 'sf' + i, name: 'F' + i, parentId: '', game: 'poe2' })),
    bookmarks: [], settings: {},
  };
  const syncEncoded = Buffer.from(JSON.stringify(syncPayload), 'utf8').toString('base64');
  const syncMeta = { version: 3, chunks: Math.ceil(syncEncoded.length / 4000), size: syncEncoded.length };
  const syncChunks = [];
  for (let i = 0; i < syncEncoded.length; i += 4000) syncChunks.push(syncEncoded.slice(i, i + 4000));
  await run('chrome.storage.sync.get = (keys) => {'
    + ' const meta = ' + JSON.stringify(syncMeta) + ';'
    + ' const parts = ' + JSON.stringify(syncChunks) + ';'
    + ' if (!Array.isArray(keys)) return Promise.resolve({ ptcSyncMeta: meta });'
    + ' const out = {}; keys.forEach((key, i) => { out[key] = parts[i] || ""; });'
    + ' return Promise.resolve(out); }');
  const pulled = await run('pullSync()');
  ok(pulled.ok, 'a well-formed sync payload still pulls' + (pulled && pulled.error ? ' [' + pulled.error + ']' : ''));
  eq(pulled.folders, 500, 'and its folders are cut to the cap');

  const legacySyncEncoded = Buffer.from(JSON.stringify({
    folders: [{ id: 'legacy-f', name: 'Legacy', parentId: '', game: 'poe2' }],
    bookmarks: [], settings: {},
  }), 'utf8').toString('base64');
  await run('chrome.storage.sync.get = (keys) => {'
    + ' const meta = { chunks: 1 }; const part = ' + JSON.stringify(legacySyncEncoded) + ';'
    + ' if (!Array.isArray(keys)) return Promise.resolve({ ptcSyncMeta: meta });'
    + ' const out = {}; keys.forEach((key) => { out[key] = part; });'
    + ' return Promise.resolve(out); }');
  const pulledLegacy = await run('pullSync()');
  ok(pulledLegacy.ok && pulledLegacy.folders === 1,
    'an older sync payload without size/app metadata still pulls');

  /* ---- the theme rename migrates once, then respects a later choice ---- */
  await run('chrome.storage.local.set({ ptcSettings: { theme: "graphite" }, ptcMigrationObsidianTheme: false })');
  await run('migrateObsidianTheme()');
  eq((store.ptcSettings || {}).theme, 'obsidian', 'a stored graphite theme moves to obsidian once');
  await run('chrome.storage.local.set({ ptcSettings: { theme: "graphite" } })');
  await run('migrateObsidianTheme()');
  eq((store.ptcSettings || {}).theme, 'graphite', 'and a later choice of Graphite is left alone');

  /* ---- overlapping checks and the trade pacing slot ---- */
  await run('chrome.storage.local.set({ watchedItems: [], ptcPriceCache: {} })');
  await run('handleWatchAdd(' + JSON.stringify(record) + ')');
  state.fetchMode = 'available';
  const firstCheck = run('checkWatchers(true)');
  const overlapCheck = await run('checkWatchers(true)');
  eq(overlapCheck.skipped, true, 'a second watcher check while one runs is skipped');
  await firstCheck;

  await run('chrome.storage.local.set({ ptcSearchWatches: ' + JSON.stringify([{
    id: 'sw-overlap', name: 'watch', enabled: true, game: 'poe2', league: 'Forbidden Rites',
    queryId: 'not-a-query', lastChecked: 0, seen: {}, notified: {},
  }]) + ' })');
  const firstSearchCheck = run('checkSearchWatches(true)');
  const overlapSearchCheck = await run('checkSearchWatches(true)');
  eq(overlapSearchCheck.skipped, true, 'and so is a second search-watch check');
  await firstSearchCheck;

  await run('lastTradeSearchAt = 0; nextTradeRequestAt = 0;');
  const pacingStarted = Date.now();
  await Promise.all([run('tradeSearchThrottle()'), run('tradeSearchThrottle()')]);
  ok(Date.now() - pacingStarted >= 4900, 'two concurrent throttles reserve separate slots instead of waking together');

  state.fetchCalls = 0;
  state.fetchMode = 'available';
  await run('nextTradeRequestAt = Date.now() + 1200;');
  const headerPacingStarted = Date.now();
  await run('runTradeSearch("poe2", "Forbidden Rites", { status: { option: "available" } }, { price: "asc" })');
  ok(Date.now() - headerPacingStarted >= 1100 && state.fetchCalls === 1,
    'a trade search waits for the header pacing before it sends');
  await run('nextTradeRequestAt = 0;');

  /* ---- hard ends: duplicated import ids, preset URLs, icon memory, alarms ---- */
  await run('chrome.storage.local.set({ collections: ' + JSON.stringify([
    { id: 'c-lot4', name: 'Lot 4 build', game: 'poe1' },
  ]) + ', savedItems: [] })');
  const dupEntry = {
    id: 'gear-dup',
    item: {
      baseType: 'Vaal Regalia', typeLine: 'Vaal Regalia', slot: 'Body Armour',
      itemClass: 'Body Armours', ilvl: 86,
      explicitMods: ['+80 to maximum Life', 'x'.repeat(500), { description: '+40% to Chaos Resistance' }],
    },
    stats: { life: 80, mana: 10, ilvl: 86, evil: { nested: true } },
  };
  const dupImport = await run('handleTargetImport(' + JSON.stringify({
    collectionId: 'c-lot4', game: 'poe1', league: 'Standard', items: [dupEntry, dupEntry],
  }) + ')');
  eq(dupImport.saved, 1, 'the same imported gear twice in one payload is saved once');
  eq((store.savedItems || []).filter((entry) => entry.id === 'gear-dup').length, 1,
    'and stored once');
  const lot4Gear = ((store.collections || []).find((entry) => entry.id === 'c-lot4') || {}).gear || [];
  eq(lot4Gear.length, 1, 'the build gear list follows the saved record');
  eq(lot4Gear[0].mods.length, 3, 'with its modifier lines');
  ok(lot4Gear[0].mods[1].length <= 400, 'bounded in length');
  eq(Object.keys(lot4Gear[0].stats).sort(), ['ilvl', 'life', 'mana'],
    'and with only the known numeric stats');

  const badPreset = await run('sanitizePreset({ queryId: "", url: "https://evil.example/phish" })');
  eq(badPreset, null, 'a preset with only a foreign URL is nothing to save');
  const strippedPreset = await run('sanitizePreset({ queryId: "q1", url: "https://evil.example/phish" })');
  eq(strippedPreset.url, '', 'a foreign preset URL is dropped, the query id stays');
  const goodPreset = await run('sanitizePreset({ queryId: "q1", url: "https://www.pathofexile.com/trade/search/Standard/q1" })');
  eq(goodPreset.url, 'https://www.pathofexile.com/trade/search/Standard/q1', 'a trade preset URL is kept');
  const sitePreset = await run('sanitizePreset({ queryId: "q1", url: "https://pathofexile2.com/trade/search/poe2/Standard/q1" })');
  eq(sitePreset && sitePreset.url, 'https://pathofexile2.com/trade/search/poe2/Standard/q1',
    'a pathofexile2.com preset URL is kept');
  const badSitePreset = await run('sanitizePreset({ queryId: "q1", url: "https://pathofexile2.com/trade/search/Standard/q1" })');
  eq(badSitePreset && badSitePreset.url, '',
    'a malformed pathofexile2.com URL is dropped');

  eq(await run('safeTradeUrl("https://pathofexile2.com/trade/search/poe2/Standard/abc")'),
    'https://pathofexile2.com/trade/search/poe2/Standard/abc', 'the build page capture keeps a pathofexile2.com link');
  eq(await run('safeTradeUrl("https://pathofexile2.com.evil.example/trade/search/poe2/Standard/abc")'), '',
    'the build page capture rejects a lookalike trade host');

  await run('chrome.storage.local.set({ searchHistory: [] })');
  await run('handleHistoryAdd(' + JSON.stringify({
    url: 'https://pathofexile2.com/trade/search/poe2/Standard/sitehistory',
    queryId: 'sitehistory', league: 'Standard', game: 'poe2', name: 'Site search',
  }) + ')');
  const siteHistory = (store.searchHistory || [])[0] || {};
  eq(siteHistory.url, 'https://pathofexile2.com/trade/search/poe2/Standard/sitehistory',
    'search history stores the pathofexile2.com address');
  eq(siteHistory.game, 'poe2', 'and its game stays PoE 2');

  const siteTemplate = 'https://pathofexile2.com/trade/search/poe2/Forbidden%20Rites/abc123';
  const activeReply = await browser.dispatch({ type: 'ptc:trade:active', url: siteTemplate, name: 'Site search' }, {});
  ok(activeReply && activeReply.ok, 'a pathofexile2.com trade tab is accepted as the active trade page');
  await new Promise((resolve) => setTimeout(resolve, 20));
  eq((store.activeTrade || {}).url, siteTemplate, 'and kept as the URL template');
  eq(await run('buildTradeUrl("poe2", "Forbidden Rites", "newid", false, ' + JSON.stringify(siteTemplate) + ')'),
    'https://pathofexile2.com/trade/search/poe2/Forbidden%20Rites/newid',
    'a search URL built from it stays on pathofexile2.com');
  await run('chrome.storage.local.set({ activeTrade: null, searchHistory: [] })');

  const memoSize = await run('(function () { iconMemo.clear();'
    + ' for (let i = 0; i < 650; i += 1) iconMemo.set("k" + i, "icon" + i);'
    + ' trimIconMemo(); return iconMemo.size; })()');
  eq(memoSize, 600, 'the icon memo is trimmed in memory, not only when stored');
  eq(await run('iconMemo.has("k649") && !iconMemo.has("k0")'), true, 'keeping the newest entries');

  await run('chrome.storage.local.set({ watchedItems: [], ptcSearchWatches: [] })');
  await run('ensureWatchAlarm()');
  ok(!alarms.has('ptc-watch-check') && !alarms.has('ptc-search-watch'),
    'with nothing to check, no alarm is left scheduled');
  await run('handleWatchAdd(' + JSON.stringify(record) + ')');
  ok(alarms.has('ptc-watch-check') && !alarms.has('ptc-search-watch'),
    'adding a watcher schedules only its alarm');
  await run('handleWatchRemove("listing-1")');
  ok(!alarms.has('ptc-watch-check'), 'and removing the last watcher clears it again');

  await run('tradeBlockRestorePromise = null; tradeBlockedUntil = 0;'
    + ' chrome.storage.local.set({ ptcTradeBlockedUntil: Date.now() + 60000 })');
  await run('ensureTradeBlockRestored()');
  ok(await run('tradeBlockRemaining() > 0'), 'the persisted trade block is restored before pacing decisions');

  const boundedRead = await run('(async () => { const enc = new TextEncoder();'
    + ' const parts = [enc.encode("a".repeat(600000)), enc.encode("b".repeat(600000))]; let i = 0;'
    + ' const stream = { getReader: () => ({'
    + ' read: async () => (i < parts.length ? { done: false, value: parts[i++] } : { done: true }),'
    + ' cancel: async () => {}, releaseLock: () => {} }) };'
    + ' try { await readBoundedText(stream, 1000000); return "not thrown"; }'
    + ' catch (error) { return error.message; } })()');
  eq(boundedRead, 'Response is too large.', 'a streamed body stops as soon as it passes the bound');

  /* ---- fire-and-forget alert broadcasts catch their own failures ---- */
  let rejected = null;
  const onUnhandled = (reason) => { rejected = reason; };
  process.on('unhandledRejection', onUnhandled);
  try {
    await run('globalThis.__auditOriginalBroadcast = broadcastAlert;'
      + ' broadcastAlert = async () => { throw new Error("simulated broadcast failure"); };');
    await run('chrome.storage.local.set({ watchedItems: [], ptcPriceCache: {}, ptcSettings: {} })');
    await run('handleWatchAdd(' + JSON.stringify(record) + ')');
    state.fetchMode = 'available';
    await run('checkWatchers(true)');
    state.fetchMode = 'cheaper';
    await run('checkWatchers(true)');
    const sellerAlert = await browser.dispatch({
      type: 'ptc:seller:alert', ign: 'AuditSeller', itemName: 'Audit Item', ignKey: 'auditeur',
    });
    ok(sellerAlert && sellerAlert.ok, 'a seller alert is answered even when the alert broadcast fails');
    await new Promise((resolve) => setTimeout(resolve, 30));
    eq(rejected, null, 'a failing alert broadcast never becomes an unhandled rejection');
  } finally {
    process.off('unhandledRejection', onUnhandled);
    await run('broadcastAlert = globalThis.__auditOriginalBroadcast; delete globalThis.__auditOriginalBroadcast;');
  }

  console.log('PASS ' + passed + ' assertions');
})().catch((error) => {
  console.error('FAIL:', error && error.message);
  process.exit(1);
});
