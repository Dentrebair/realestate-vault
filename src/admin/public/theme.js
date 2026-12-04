// Applies a theme picked on the board before the page paints. With nothing saved, the board follows the system setting.
try {
  const saved = localStorage.getItem('board-theme');
  if (saved === 'dark' || saved === 'light') document.documentElement.dataset.theme = saved;
} catch { /* storage blocked: the system setting applies */ }
