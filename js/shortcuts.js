export function initShortcuts({
  onOpenPalette,
  onCloseModals,
  onLaunchByNumber,
  isModalOpen,
}) {
  window.addEventListener("keydown", (event) => {
    if (event.repeat) return;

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

    // Atalhos automáticos 1–9 e 0 para as 10 primeiras ferramentas
    if (!event.ctrlKey && !event.altKey && !event.metaKey && /^[0-9]$/.test(event.key)) {
      event.preventDefault();
      onLaunchByNumber(event.key);
    }
  });
}
