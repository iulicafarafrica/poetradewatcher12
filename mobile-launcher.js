/* Tiny Firefox for Android launcher popup.
   Firefox for Android has no sidebar API (chrome.sidebarAction is undefined),
   so tapping the extension in the extensions menu opens this popup instead.
   It asks the background page to focus or open the panel as a regular tab,
   then closes itself immediately. If the message cannot be answered, it opens
   the panel tab directly as a fallback. */
(async () => {
  let opened = false;
  try {
    const answer = await chrome.runtime.sendMessage({ type: 'ptc:panel:open' });
    opened = !!(answer && answer.ok);
  } catch (error) {
    /* fall through to opening the tab directly */
  }
  if (!opened) {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel.html'), active: true });
    } catch (error) {
      /* nothing else can open the panel */
    }
  }
  try {
    window.close();
  } catch (error) {
    /* the browser closes the popup itself after opening a tab */
  }
})();
