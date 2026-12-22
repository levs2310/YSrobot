/* 开发进度页：清单勾选状态保存在本机浏览器 */
(() => {
  const STORAGE_KEY = 'ys-progress-checklist';
  const items = Array.from(document.querySelectorAll('.check-item input[data-key]'));
  if (!items.length) return;

  let state = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    state = raw ? JSON.parse(raw) || {} : {};
  } catch (err) {
    state = {};
  }

  const syncLabel = (input) => {
    const label = input.closest('.check-item');
    if (!label) return;
    label.classList.toggle('is-checked', input.checked);
  };

  items.forEach((input) => {
    const key = input.dataset.key;
    if (!key) return;
    if (Object.prototype.hasOwnProperty.call(state, key)) {
      input.checked = !!state[key];
    }
    syncLabel(input);

    input.addEventListener('change', () => {
      state[key] = input.checked;
      syncLabel(input);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (err) {
        /* 隐私模式下可能写不了 localStorage，忽略即可 */
      }
    });
  });
})();
