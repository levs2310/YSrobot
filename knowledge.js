/* ============================================================
   知识库页面
   - 读取 knowledge-notes.js 里的静态笔记
   - 卡片网格、分类筛选、关键词搜索
   - 点击卡片在弹窗内阅读；新建笔记保存在本机 localStorage，可删除
   ============================================================ */
(() => {
  const STORAGE_KEY = 'ys-knowledge-local-notes';
  const baseNotes = Array.isArray(window.YUANSHAN_NOTES) ? window.YUANSHAN_NOTES.slice() : [];

  const listEl = document.getElementById('kbList');
  const filtersEl = document.getElementById('kbFilters');
  const countEl = document.getElementById('kbCount');
  const readerEl = document.getElementById('kbReader');
  const readerDialog = document.getElementById('readerDialog');
  const searchEl = document.getElementById('kbSearch');
  const newBtn = document.getElementById('kbNewBtn');
  const dialog = document.getElementById('noteDialog');
  const form = document.getElementById('noteForm');
  const datalistEl = document.getElementById('noteCategories');
  const titleInput = document.getElementById('noteTitle');
  const categoryInput = document.getElementById('noteCategory');
  const tagsInput = document.getElementById('noteTags');
  const contentInput = document.getElementById('noteContent');

  if (!listEl || !readerEl) return;

  let localNotes = [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    localNotes = Array.isArray(parsed) ? parsed.filter((n) => n && n.id && n.title) : [];
  } catch (err) {
    localNotes = [];
  }

  let activeCategory = '全部';
  let query = '';
  let activeId = null;

  const saveLocal = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(localNotes));
    } catch (err) {
      /* 隐私模式下可能写不了 localStorage，忽略即可 */
    }
  };

  const allNotes = () => {
    const local = localNotes.map((note) => ({ ...note, isLocal: true }));
    const base = baseNotes.map((note) => ({ ...note, isLocal: false }));
    return local.concat(base);
  };

  const findNote = (id) => allNotes().find((note) => note.id === id) || null;

  const cleanHash = () => {
    try {
      history.replaceState(null, '', location.pathname + location.search);
    } catch (err) {
      /* file:// 等环境下可能不允许改地址，忽略 */
    }
  };

  const filteredNotes = () => {
    const q = query.trim().toLowerCase();
    return allNotes().filter((note) => {
      if (activeCategory !== '全部' && note.category !== activeCategory) return false;
      if (!q) return true;
      const haystack = [
        note.title,
        note.category,
        (note.tags || []).join(' '),
        note.excerpt || '',
        note.content || ''
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  };

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function renderFilters() {
    if (!filtersEl) return;
    const categories = ['全部'];
    allNotes().forEach((note) => {
      const cat = note.category || '其他';
      if (!categories.includes(cat)) categories.push(cat);
    });

    filtersEl.textContent = '';
    filtersEl.hidden = categories.length <= 1;

    categories.forEach((cat) => {
      const btn = el('button', 'kb-filter', cat);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(cat === activeCategory));
      if (cat === activeCategory) btn.classList.add('is-active');
      btn.addEventListener('click', () => {
        activeCategory = cat;
        renderFilters();
        renderList();
      });
      filtersEl.append(btn);
    });

    if (datalistEl) {
      datalistEl.textContent = '';
      categories.slice(1).forEach((cat) => {
        const option = document.createElement('option');
        option.value = cat;
        datalistEl.append(option);
      });
    }
  }

  function renderList() {
    const notes = filteredNotes();
    listEl.textContent = '';

    if (countEl) {
      const total = allNotes().length;
      countEl.textContent = notes.length === total ? `共 ${total} 篇笔记` : `找到 ${notes.length} / ${total} 篇`;
    }

    if (!notes.length) {
      const text = allNotes().length === 0
        ? '还没有笔记，点击「新建笔记」开始记录。'
        : '没有找到匹配的笔记，换个关键词试试。';
      listEl.append(el('p', 'kb-empty', text));
      return;
    }

    notes.forEach((note) => {
      const card = el('button', 'kb-card');
      card.type = 'button';
      card.dataset.id = note.id;
      card.setAttribute('aria-haspopup', 'dialog');
      if (note.id === activeId) card.classList.add('is-active');

      const meta = el('span', 'kb-card-meta');
      meta.append(el('span', 'kb-card-cat', note.category || '其他'));
      if (note.date) meta.append(el('time', 'kb-card-date', note.date));
      if (note.isLocal) meta.append(el('span', 'kb-card-local', '本地'));

      card.append(meta);
      card.append(el('strong', 'kb-card-title', note.title));
      if (note.excerpt) card.append(el('span', 'kb-card-excerpt', note.excerpt));
      card.append(el('span', 'kb-card-more', '阅读笔记 →'));

      card.addEventListener('click', () => selectNote(note.id));
      listEl.append(card);
    });
  }

  function renderReader(note) {
    readerEl.textContent = '';

    const head = el('header', 'kb-reader-head');
    const meta = el('div', 'kb-reader-meta');
    meta.append(el('span', 'kb-cat', note.category || '其他'));
    if (note.date) meta.append(el('time', 'kb-reader-date', note.date));
    if (note.isLocal) meta.append(el('span', 'kb-local-tag', '本地笔记'));

    const title = el('h2', 'kb-reader-title', note.title);
    title.id = 'kbReaderTitle';
    head.append(meta, title);

    if (Array.isArray(note.tags) && note.tags.length) {
      const tags = el('ul', 'kb-tags');
      note.tags.forEach((tag) => tags.append(el('li', '', tag)));
      head.append(tags);
    }

    const body = el('div', 'kb-reader-body');
    const blocks = String(note.content || '').split(/\n{2,}/);
    blocks.forEach((block) => {
      if (!block.trim()) return;
      body.append(el('p', '', block));
    });

    readerEl.append(head, body);

    if (note.isLocal) {
      const foot = el('footer', 'kb-reader-foot');
      const del = el('button', 'kb-delete-btn', '删除这篇笔记');
      del.type = 'button';
      del.addEventListener('click', () => {
        if (!window.confirm(`确定删除「${note.title}」吗？`)) return;
        localNotes = localNotes.filter((item) => item.id !== note.id);
        saveLocal();
        activeId = null;
        closeReaderDialog();
        renderFilters();
        renderList();
        cleanHash();
      });
      foot.append(del);
      readerEl.append(foot);
    }
  }

  const openReaderDialog = () => {
    if (!readerDialog) return;
    if (typeof readerDialog.showModal === 'function') {
      if (!readerDialog.open) readerDialog.showModal();
    } else {
      readerDialog.setAttribute('open', '');
    }
    document.body.classList.add('dialog-open');
  };

  const closeReaderDialog = () => {
    if (!readerDialog) return;
    if (typeof readerDialog.close === 'function') {
      if (readerDialog.open) readerDialog.close();
    } else {
      readerDialog.removeAttribute('open');
    }
    document.body.classList.remove('dialog-open');
  };

  function selectNote(id) {
    const note = findNote(id);
    if (!note) return;
    activeId = id;
    renderList();
    renderReader(note);
    openReaderDialog();
    try {
      history.replaceState(null, '', '#' + encodeURIComponent(id));
    } catch (err) {
      /* file:// 等环境下可能不允许改地址，忽略 */
    }
  }

  if (searchEl) {
    searchEl.addEventListener('input', () => {
      query = searchEl.value || '';
      renderList();
    });
  }

  if (readerDialog) {
    readerDialog.querySelectorAll('[data-reader-close]').forEach((btn) => {
      btn.addEventListener('click', closeReaderDialog);
    });
    readerDialog.addEventListener('click', (event) => {
      if (event.target === readerDialog) closeReaderDialog();
    });
    readerDialog.addEventListener('close', () => {
      document.body.classList.remove('dialog-open');
      activeId = null;
      cleanHash();
      renderList();
    });
  }

  /* 新建笔记弹窗 */
  const closeDialog = () => {
    if (!dialog) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
    document.body.classList.remove('dialog-open');
  };

  const openDialog = () => {
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    document.body.classList.add('dialog-open');
    window.setTimeout(() => {
      if (titleInput) titleInput.focus();
    }, 40);
  };

  if (newBtn && dialog) newBtn.addEventListener('click', openDialog);

  if (dialog) {
    dialog.querySelectorAll('[data-note-close]').forEach((btn) => {
      btn.addEventListener('click', closeDialog);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog();
    });
    dialog.addEventListener('close', () => {
      document.body.classList.remove('dialog-open');
      if (form) form.reset();
    });
  }

  if (form) {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const title = (titleInput ? titleInput.value : '').trim();
      const content = (contentInput ? contentInput.value : '').trim();
      if (!title || !content) return;

      const category = (categoryInput ? categoryInput.value : '').trim() || '其他';
      const tags = (tagsInput ? tagsInput.value : '')
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean);

      const now = new Date();
      const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const id = 'local-' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 6);
      const excerpt = content.replace(/\s+/g, ' ').slice(0, 78) + (content.length > 78 ? '…' : '');
      const note = { id, title, category, date, tags, excerpt, content };

      localNotes.unshift(note);
      saveLocal();

      activeCategory = '全部';
      query = '';
      if (searchEl) searchEl.value = '';

      closeDialog();
      renderFilters();
      selectNote(id);
    });
  }

  /* 初始化 */
  renderFilters();
  renderList();

  let hashId = '';
  try {
    hashId = decodeURIComponent(location.hash.replace(/^#/, ''));
  } catch (err) {
    hashId = '';
  }
  if (hashId && findNote(hashId)) selectNote(hashId);

  window.addEventListener('hashchange', () => {
    let id = '';
    try {
      id = decodeURIComponent(location.hash.replace(/^#/, ''));
    } catch (err) {
      id = '';
    }
    if (id && findNote(id) && id !== activeId) {
      selectNote(id);
    } else if (!id && activeId) {
      closeReaderDialog();
    }
  });
})();
