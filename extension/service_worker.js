console.log("AI Helper Service Worker bezi.");

// Povoliť otvorenie side panelu kliknutím na ikonu rozšírenia
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error(error));

// EXTRA POISTKA: Toto zaručí, že ak klikneš na ikonku, naisto sa otvorí Side Panel a nie popup
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId });
});
