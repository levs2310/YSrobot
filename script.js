(() => {
  const header = document.getElementById('siteHeader');
  const menuToggle = document.getElementById('menuToggle');
  const mobileMenu = document.getElementById('mobileMenu');
  const menuLabel = menuToggle ? menuToggle.querySelector('.menu-label') : null;
  const navLinks = Array.from(document.querySelectorAll('.nav-link'));
  const page = document.body.dataset.page || 'home';
  const navKey = document.body.dataset.nav || page;
  const sectionIds = page === 'home' ? ['top', 'contact'] : [];
  const sections = sectionIds.map((id) => document.getElementById(id));
  const desktopQuery = window.matchMedia('(min-width: 901px)');

  let menuOpen = false;
  let scrollQueued = false;

  /* 移动端：开源分组展开 / 收起 */
  const mobileGroups = Array.from(document.querySelectorAll('[data-mobile-group]'));
  const closeMobileGroups = () => {
    mobileGroups.forEach((group) => {
      group.classList.remove('is-open');
      const toggle = group.querySelector('.mobile-group-toggle');
      const sub = group.querySelector('.mobile-subnav');
      if (toggle) toggle.setAttribute('aria-expanded', 'false');
      if (sub) sub.hidden = true;
    });
  };

  mobileGroups.forEach((group) => {
    const toggle = group.querySelector('.mobile-group-toggle');
    const sub = group.querySelector('.mobile-subnav');
    if (!toggle || !sub) return;
    toggle.addEventListener('click', () => {
      const open = !group.classList.contains('is-open');
      group.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      sub.hidden = !open;
    });
  });

  const setMenu = (open) => {
    menuOpen = open;
    if (!open) closeMobileGroups();
    document.body.classList.toggle('menu-open', open);
    if (mobileMenu) {
      mobileMenu.classList.toggle('is-open', open);
      mobileMenu.setAttribute('aria-hidden', String(!open));
      mobileMenu.inert = !open;
    }
    if (menuToggle) {
      menuToggle.setAttribute('aria-expanded', String(open));
      menuToggle.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
    }
    if (menuLabel) menuLabel.textContent = open ? '关闭' : '菜单';
    if (open && mobileMenu) {
      const firstLink = mobileMenu.querySelector('a');
      if (firstLink) window.setTimeout(() => firstLink.focus(), 80);
    }
  };

  if (mobileMenu) mobileMenu.inert = true;

  if (menuToggle && mobileMenu) {
    menuToggle.addEventListener('click', () => setMenu(!menuOpen));
  }

  if (mobileMenu) {
    mobileMenu.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => setMenu(false));
    });
  }

  /* 桌面端：开源下拉 */
  const dropdownItems = Array.from(document.querySelectorAll('[data-dropdown]'));
  const closeDropdowns = (except) => {
    dropdownItems.forEach((item) => {
      if (item === except) return;
      item.classList.remove('is-open');
      const toggle = item.querySelector('.nav-dropdown-toggle');
      if (toggle) toggle.setAttribute('aria-expanded', 'false');
    });
  };

  dropdownItems.forEach((item) => {
    const toggle = item.querySelector('.nav-dropdown-toggle');
    if (!toggle) return;
    let openedByHover = false;

    const setOpen = (open) => {
      if (open) closeDropdowns(item);
      item.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (!open) openedByHover = false;
    };

    toggle.addEventListener('click', (event) => {
      /* 链接型菜单（项目/开源）：点击直接进入默认页面 */
      if (toggle.tagName === 'A' && toggle.getAttribute('href')) {
        setOpen(false);
        return;
      }
      event.preventDefault();
      /* 悬停已经打开时，点击保持展开，避免“移上去打开、点一下又关掉” */
      if (item.classList.contains('is-open') && openedByHover) {
        openedByHover = false;
        return;
      }
      setOpen(!item.classList.contains('is-open'));
    });

    item.addEventListener('focusin', () => {
      if (!desktopQuery.matches) return;
      if (!item.classList.contains('is-open')) setOpen(true);
    });

    item.addEventListener('mouseenter', () => {
      if (!desktopQuery.matches) return;
      if (!item.classList.contains('is-open')) {
        openedByHover = true;
        setOpen(true);
      }
    });

    item.addEventListener('mouseleave', () => {
      if (!desktopQuery.matches) return;
      setOpen(false);
    });

    item.addEventListener('focusout', (event) => {
      if (event.relatedTarget && item.contains(event.relatedTarget)) return;
      if (desktopQuery.matches && item.matches(':hover')) return;
      setOpen(false);
    });
  });

  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-dropdown]')) closeDropdowns();
  });

  const contactDialog = document.getElementById('contactDialog');
  const contactTriggers = Array.from(document.querySelectorAll('[data-contact-open]'));
  let lastContactTrigger = null;

  const openContact = () => {
    if (!contactDialog || contactDialog.open) return;
    if (menuOpen) setMenu(false);
    if (typeof contactDialog.showModal === 'function') {
      contactDialog.showModal();
    } else {
      contactDialog.setAttribute('open', '');
    }
    document.body.classList.add('dialog-open');
  };

  const closeContact = () => {
    if (!contactDialog) return;
    if (typeof contactDialog.close === 'function') {
      contactDialog.close();
    } else {
      contactDialog.removeAttribute('open');
    }
    document.body.classList.remove('dialog-open');
  };

  contactTriggers.forEach((trigger) => {
    trigger.addEventListener('click', (event) => {
      event.preventDefault();
      lastContactTrigger = trigger;
      openContact();
    });
  });

  if (contactDialog) {
    contactDialog.querySelectorAll('[data-contact-close]').forEach((button) => {
      button.addEventListener('click', closeContact);
    });

    contactDialog.addEventListener('click', (event) => {
      if (event.target === contactDialog) closeContact();
    });

    contactDialog.addEventListener('close', () => {
      document.body.classList.remove('dialog-open');
      if (!lastContactTrigger) return;
      const focusTarget = mobileMenu && mobileMenu.contains(lastContactTrigger) ? menuToggle : lastContactTrigger;
      window.requestAnimationFrame(() => focusTarget.focus());
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (menuOpen) {
      setMenu(false);
      if (menuToggle) menuToggle.focus();
    }
    const openDropdown = dropdownItems.find((item) => item.classList.contains('is-open'));
    if (openDropdown) {
      closeDropdowns();
      const toggle = openDropdown.querySelector('.nav-dropdown-toggle');
      if (toggle) toggle.focus();
    }
  });

  const closeOnDesktop = (event) => {
    if (event.matches && menuOpen) setMenu(false);
  };

  if (desktopQuery.addEventListener) {
    desktopQuery.addEventListener('change', closeOnDesktop);
  } else {
    desktopQuery.addListener(closeOnDesktop);
  }

  const updateScrollState = () => {
    const y = window.scrollY || window.pageYOffset;
    if (header) header.classList.toggle('is-scrolled', y > 8);

    const marker = y + (header ? header.offsetHeight : 0) + 44;
    let current = page === 'home' ? 'top' : navKey;

    sections.forEach((section, index) => {
      if (section && section.offsetTop <= marker) {
        current = sectionIds[index];
      }
    });

    if (sections.length && document.documentElement.scrollHeight > window.innerHeight + 120 &&
        y + window.innerHeight >= document.documentElement.scrollHeight - 4) {
      current = sectionIds[sectionIds.length - 1];
    }

    navLinks.forEach((link) => {
      const isCurrent = link.dataset.section === current;
      link.classList.toggle('is-active', isCurrent);
      if (isCurrent) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    });

    document.querySelectorAll('.mobile-group-toggle[data-section]').forEach((el) => {
      el.classList.toggle('is-current', el.dataset.section === current);
    });

    scrollQueued = false;
  };

  const requestScrollUpdate = () => {
    if (scrollQueued) return;
    scrollQueued = true;
    window.requestAnimationFrame(updateScrollState);
  };

  window.addEventListener('scroll', requestScrollUpdate, { passive: true });
  window.addEventListener('resize', requestScrollUpdate);
  updateScrollState();

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const revealItems = Array.from(document.querySelectorAll('.reveal'));

  if (reduceMotion || !('IntersectionObserver' in window)) {
    revealItems.forEach((item) => item.classList.add('is-visible'));
  } else {
    const observer = new IntersectionObserver((entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          obs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });

    revealItems.forEach((item) => observer.observe(item));
  }
})();
