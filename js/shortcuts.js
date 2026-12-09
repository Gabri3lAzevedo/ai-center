export function initShortcuts({
  onOpenPalette,
  onCloseModals,
  onLaunchByNumber,
  isModalOpen,
}) {
  window.addEventListener("keydown", (event) => {
    const target = event.target;
    const isTyping =
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable);

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      onOpenPalette();
      return;
    }

    if (event.key === "Escape") {
      onCloseModals();
      return;
    }

    if (isTyping || isModalOpen()) return;

    if (!event.ctrlKey && !event.altKey && !event.metaKey && /^[1-9]$/.test(event.key)) {
      event.preventDefault();
      onLaunchByNumber(event.key);
    }
  });
}
