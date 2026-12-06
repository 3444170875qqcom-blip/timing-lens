/**
 * TimingLens v0.5.0 — Cross-Browser Background Script
 * Supports Chrome/Edge MV3 sidePanel and Firefox sidebarAction.
 */

const api = typeof browser !== "undefined" ? browser : chrome;

if (api.sidePanel && typeof api.sidePanel.setPanelBehavior === "function") {
  api.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

if (api.action && api.action.onClicked) {
  api.action.onClicked.addListener(async (tab) => {
    if (api.sidebarAction && typeof api.sidebarAction.open === "function") {
      try {
        await api.sidebarAction.open();
      } catch {
        // Ignore if already open
      }
      return;
    }
    if (api.sidePanel && typeof api.sidePanel.open === "function" && tab?.windowId) {
      try {
        await api.sidePanel.open({ windowId: tab.windowId });
      } catch {
        // Ignore
      }
    }
  });
}
