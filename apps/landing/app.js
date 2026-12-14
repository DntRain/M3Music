(() => {
  'use strict';

  const CLI_SNIPPETS = {
    web: `git clone https://github.com/DntRain/M3Music.git
cd M3Music && npm install
npm run dev`,
    desktop: `npm run desktop
./scripts/install-linux-desktop.sh`,
    tui: `npm run build:tui
./apps/tui/target/release/m3-tui`,
  };

  function initHeroWindow() {
    const btns = Array.from(document.querySelectorAll('.wmode-btn'));
    const shotImg = document.getElementById('heroShotImg');
    const iframe = document.getElementById('heroLiveIframe');
    if (!btns.length || !shotImg || !iframe) return;

    let iframeLoaded = false;

    function mountLive() {
      if (!iframeLoaded) {
        iframe.src = 'https://m3.ikkox.com/';
        iframe.addEventListener(
          'load',
          () => {
            iframeLoaded = true;
            if (iframe.dataset.wanted === 'live') {
              iframe.classList.add('active');
            }
          },
          { once: true }
        );
      } else {
        iframe.classList.add('active');
      }
    }

    function setMode(mode) {
      btns.forEach((b) => b.classList.toggle('active', b.dataset.wmode === mode));
      iframe.dataset.wanted = mode;

      if (mode === 'live') {
        mountLive();
        return;
      }

      iframe.classList.remove('active');
      if (mode === 'dark') {
        shotImg.src = './shots/dark-home.webp';
      } else if (mode === 'search') {
        shotImg.src = './shots/light-search.webp';
      } else {
        shotImg.src = './shots/light-home.webp';
      }
    }

    btns.forEach((btn) => {
      btn.addEventListener('click', () => setMode(btn.dataset.wmode));
    });

    // Default to live embedded real app right on load (with instant real screenshot underneath while loading)
    setMode('live');
  }

  function initStory() {
    const steps = Array.from(document.querySelectorAll('.story-step'));
    const imgs = Array.from(document.querySelectorAll('.story-img'));
    if (!steps.length) return;

    function activate(idx) {
      steps.forEach((s, i) => s.classList.toggle('active', i === idx));
      imgs.forEach((img, i) => img.classList.toggle('active', i === idx));
    }

    steps.forEach((s, idx) => s.addEventListener('click', () => activate(idx)));
  }

  function initLightbox() {
    const box = document.getElementById('lightbox');
    const boxImg = document.getElementById('lightboxImg');
    if (!box || !boxImg) return;

    function open(src, alt) {
      boxImg.src = src;
      boxImg.alt = alt || '';
      box.classList.add('open');
    }

    function close() {
      box.classList.remove('open');
    }

    document.querySelectorAll('[data-zoom]').forEach((el) => {
      el.addEventListener('click', () => {
        const img = el.matches('img') ? el : el.querySelector('img.active, img');
        if (img) open(img.src, img.alt);
      });
    });

    box.addEventListener('click', close);
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
    });
  }

  function initCli() {
    const tabs = Array.from(document.querySelectorAll('.cli-tab'));
    const code = document.getElementById('cliCode');
    const copy = document.getElementById('cliCopyBtn');
    let cur = 'web';

    function render(key) {
      cur = key;
      if (code) code.textContent = CLI_SNIPPETS[key] || CLI_SNIPPETS.web;
    }

    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        tabs.forEach((t) => t.classList.toggle('active', t === tab));
        render(tab.dataset.cli);
      });
    });

    copy?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(CLI_SNIPPETS[cur] || '');
        const prev = copy.textContent;
        copy.textContent = '已复制 ✓';
        setTimeout(() => (copy.textContent = prev), 1500);
      } catch {
        copy.textContent = '复制失败';
      }
    });

    render('web');
  }

  function initReveal() {
    const els = Array.from(document.querySelectorAll('.reveal'));
    if (!('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('visible'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('visible');
            io.unobserve(e.target);
          }
        });
      },
      { threshold: 0.1 }
    );
    els.forEach((el) => io.observe(el));
  }

  document.addEventListener('DOMContentLoaded', () => {
    initHeroWindow();
    initStory();
    initLightbox();
    initCli();
    initReveal();
  });
})();
