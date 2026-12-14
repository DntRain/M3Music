(() => {
  'use strict';

  const TRACKS = [
    {
      id: 't1',
      title: 'Ref:rain',
      artist: 'Aimer',
      album: 'Ref:rain / 眩いばかり',
      provider: 'ytmusic',
      providerLabel: 'YouTube Music',
      duration: '04:49',
      durationSec: 289,
      isrc: 'JPES01800124',
      bpm: '74 BPM',
      quality: 'Opus 256k',
      gradient: 'linear-gradient(135deg, #4b6584 0%, #2c3e50 100%)',
      glyph: 'R',
      lyrics: [
        {
          orig: 'いつか降った雨の匂いを',
          trans: '不知何时落下的雨的气息',
          roma: 'itsuka futta ame no nioi wo',
        },
        {
          orig: 'まだ覚えてる 窓辺の余白に',
          trans: '仍清晰记得 停留在窗边的留白里',
          roma: 'mada oboeteru madobe no yohaku ni',
        },
        {
          orig: 'ただ静かに 季節がほどけていく',
          trans: '只是安静地 任凭季节缓缓松开',
          roma: 'tada shizuka ni kisetsu ga hodokete iku',
        },
      ],
    },
    {
      id: 't2',
      title: '晴天',
      artist: '周杰伦',
      album: '叶惠美',
      provider: 'qqmusic',
      providerLabel: 'QQ音乐',
      duration: '04:29',
      durationSec: 269,
      isrc: 'TWK970300503',
      bpm: '69 BPM',
      quality: 'FLAC · 96kHz',
      gradient: 'linear-gradient(135deg, #c2926e 0%, #6f5b52 100%)',
      glyph: '晴',
      lyrics: [
        {
          orig: '故事的小黄花 从出生那年就飘着',
          trans: '原声中文 · 三层歌词与热评同步挂载',
          roma: 'gu shi de xiao huang hua cong chu sheng na nian jiu piao zhe',
        },
        {
          orig: '童年的荡秋千 随记忆一直晃到现在',
          trans: 'QQ音乐 × 网易云双源聚合去重',
          roma: 'tong nian de dang qiu qian sui ji yi yi zhi huang dao xian zai',
        },
        {
          orig: '刮风这天 我试过握着你手',
          trans: '支持桌面端全局快捷键与系统托盘',
          roma: 'gua feng zhe tian wo shi guo wo zhe ni shou',
        },
      ],
    },
    {
      id: 't3',
      title: '夜に駆ける',
      artist: 'YOASOBI',
      album: 'THE BOOK',
      provider: 'netease',
      providerLabel: '网易云音乐',
      duration: '04:21',
      durationSec: 261,
      isrc: 'JPU901903771',
      bpm: '130 BPM',
      quality: 'Lossless · LRC+',
      gradient: 'linear-gradient(135deg, #7c5c8c 0%, #2f2a4a 100%)',
      glyph: '夜',
      lyrics: [
        {
          orig: '沈むように溶けてゆくように',
          trans: '宛如沉落一般 宛如融化一般',
          roma: 'shizumu you ni tokete yuku you ni',
        },
        {
          orig: '二人だけの空が広がる夜に',
          trans: '在只属于二人的天空蔓延的夜晚',
          roma: 'futari dake no sora ga hirogaru yoru ni',
        },
        {
          orig: '「さよなら」だけだった',
          trans: '只留下一句「再见」',
          roma: 'sayonara dake datta',
        },
      ],
    },
    {
      id: 't4',
      title: 'First Love (2022 Mix)',
      artist: '宇多田ヒカル',
      album: 'First Love',
      provider: 'apple',
      providerLabel: 'Apple Music',
      duration: '04:17',
      durationSec: 257,
      isrc: 'JPTO09901010',
      bpm: '91 BPM',
      quality: 'AAC 256k · 600px',
      gradient: 'linear-gradient(135deg, #627d98 0%, #334e68 100%)',
      glyph: 'F',
      lyrics: [
        {
          orig: '最後のキスは タバコのflavorがした',
          trans: '最后的吻 带着烟草的味道',
          roma: 'saigo no kisu wa tabako no flavor ga shita',
        },
        {
          orig: 'ニガくてせつない香り',
          trans: '苦涩又令人心碎的香气',
          roma: 'nigakute setsunai kaori',
        },
        {
          orig: '明日の今頃には あなたはどこにいるんだろう',
          trans: '明天的这个时候 你又会在哪里呢',
          roma: 'ashita no imagoro ni wa anata wa doko ni irun darou',
        },
      ],
    },
    {
      id: 't5',
      title: '星茶会 (Live Acoustic)',
      artist: '灰澈 / Bilibili Audio',
      album: '独立现场拾音',
      provider: 'bilibili',
      providerLabel: 'Bilibili',
      duration: '03:54',
      durationSec: 234,
      isrc: 'CNB002104819',
      bpm: '108 BPM',
      quality: 'DASH Audio',
      gradient: 'linear-gradient(135deg, #5d7f8a 0%, #2d4356 100%)',
      glyph: '星',
      lyrics: [
        {
          orig: 'Bilibili 视频音轨直取 · 自动剥离纯音频流',
          trans: '与流媒体曲库统一编排歌单与收藏',
          roma: 'bilibili dash audio stream · unified playlist',
        },
        {
          orig: '纯音乐 / 翻唱 / Live 现场一键入队',
          trans: '支持本地历史记录与跨设备检索会话',
          roma: 'instrumental · covers · live sessions',
        },
      ],
    },
    {
      id: 't6',
      title: 'Merry Christmas Mr. Lawrence',
      artist: '坂本龍一',
      album: '1996 (Local Master)',
      provider: 'local',
      providerLabel: '本地 FLAC',
      duration: '04:46',
      durationSec: 286,
      isrc: 'JPM009600112',
      bpm: '96 BPM',
      quality: 'FLAC 24bit · Range 206',
      gradient: 'linear-gradient(135deg, #748cab 0%, #1d2d44 100%)',
      glyph: '坂',
      lyrics: [
        {
          orig: 'Local FLAC · HTTP Range 206 零转码直出',
          trans: '自动扫描本地 .lrc 歌词与 music-metadata 标签',
          roma: 'local flac · wav · opus · navidrome / opensubsonic',
        },
        {
          orig: '与云端音源平等共处同一队列与歌单',
          trans: '双卡座 Web Audio 响度归一化与无爆音淡入淡出',
          roma: 'dual-deck equal-power crossfade engine',
        },
      ],
    },
  ];

  const CLI_SNIPPETS = {
    quick: `# 克隆仓库并安装依赖 (需 Node.js >= 22.5.0)
git clone https://github.com/DntRain/M3Music.git
cd M3Music
npm install

# 开发热更新模式 (Server + Vite Web)
npm run dev`,
    desktop: `# 一键构建并启动 Electron 原生桌面壳
npm run desktop

# Linux 桌面集成 (安装 m3 命令、图标与 MPRIS 媒体键桥接)
./scripts/install-linux-desktop.sh`,
    tui: `# 编译并运行原生 Rust 终端客户端 (ratatui + mpv IPC)
# 自动复用 ~/.config/rmpc/theme.ron 配色主题
npm run build:tui
./apps/tui/target/release/m3-tui

# 或直接运行:
npm run tui`,
    server: `# 构建全量产物并以单端口生产模式运行 (默认 :3333)
npm run build
npm run start

# 校验类型与服务端单测
npm run typecheck && npm test`,
  };

  function formatHour(hour) {
    const h = Math.floor(((hour % 24) + 24) % 24);
    const m = Math.floor((hour - Math.floor(hour)) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function initSky() {
    const canvas = document.getElementById('skyCanvas');
    if (!canvas || !window.M3SkyEngine) return;
    const engine = window.M3SkyEngine.create(canvas);

    const pills = Array.from(document.querySelectorAll('.sky-pill'));
    const slider = document.getElementById('skyHourSlider');
    const clockEl = document.getElementById('skyClockReadout');
    const phaseEl = document.getElementById('skyPhaseLabel');

    function syncReadout(hour, label) {
      if (clockEl) clockEl.textContent = formatHour(hour);
      if (phaseEl) phaseEl.textContent = label;
      if (slider && Math.abs(parseFloat(slider.value) - hour) > 0.05) {
        slider.value = String(hour);
      }
    }

    function activatePreset(name) {
      const p = engine.setPreset(name);
      if (!p) return;
      pills.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.sky === name);
      });
      syncReadout(p.hour, p.label);
    }

    // Start with the user's real local clock hour
    const now = new Date();
    const realHour = now.getHours() + now.getMinutes() / 60;
    const initial = engine.setHour(realHour);
    syncReadout(realHour, initial.label);

    pills.forEach((btn) => {
      btn.addEventListener('click', () => {
        activatePreset(btn.dataset.sky);
      });
    });

    if (slider) {
      slider.addEventListener('input', () => {
        const val = parseFloat(slider.value);
        const p = engine.setHour(val);
        pills.forEach((btn) => btn.classList.remove('active'));
        syncReadout(val, p.label);
      });
    }
  }

  function initWorkbench() {
    const modeBtns = Array.from(document.querySelectorAll('.segment-btn'));
    const desktopWrap = document.getElementById('wbDesktopWrap');
    const tuiView = document.getElementById('wbTuiView');

    modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.stage;
        modeBtns.forEach((b) => b.classList.toggle('active', b === btn));
        if (target === 'tui') {
          desktopWrap?.classList.add('hidden');
          tuiView?.classList.add('active');
        } else {
          desktopWrap?.classList.remove('hidden');
          tuiView?.classList.remove('active');
        }
      });
    });

    // SourceModelPicker state
    let pickMode = 'multi';
    let selectedProviders = new Set(['ytmusic', 'qqmusic', 'netease', 'apple', 'bilibili', 'local']);
    let activeTrackId = TRACKS[0].id;
    let isPlaying = true;
    let progressPct = 36;
    let showTrans = true;
    let showRoma = true;

    const pickModeBtns = Array.from(document.querySelectorAll('.wb-mode-btn'));
    const sourcePills = Array.from(document.querySelectorAll('.wb-source-pill'));
    const trackListEl = document.getElementById('wbTrackList');
    const searchStatEl = document.getElementById('wbSearchStat');
    const lyricsBoxEl = document.getElementById('wbLyricsBox');
    const metaIsrcEl = document.getElementById('metaIsrc');
    const metaBpmEl = document.getElementById('metaBpm');
    const metaQualityEl = document.getElementById('metaQuality');
    const metaSourceEl = document.getElementById('metaSource');
    const dockTitleEl = document.getElementById('dockTitle');
    const dockArtistEl = document.getElementById('dockArtist');
    const dockArtEl = document.getElementById('dockArt');
    const dockProgressEl = document.getElementById('dockProgress');
    const dockPlayBtn = document.getElementById('dockPlayBtn');
    const dockPrevBtn = document.getElementById('dockPrevBtn');
    const dockNextBtn = document.getElementById('dockNextBtn');
    const dockEqEl = document.getElementById('dockEq');
    const lyricChips = Array.from(document.querySelectorAll('.wb-lyric-chip'));

    function getVisibleTracks() {
      return TRACKS.filter((t) => selectedProviders.has(t.provider));
    }

    function renderInspector(track) {
      if (!track) return;
      if (metaIsrcEl) metaIsrcEl.textContent = track.isrc;
      if (metaBpmEl) metaBpmEl.textContent = track.bpm;
      if (metaQualityEl) metaQualityEl.textContent = track.quality;
      if (metaSourceEl) metaSourceEl.textContent = track.providerLabel;

      if (dockTitleEl) dockTitleEl.textContent = track.title;
      if (dockArtistEl) dockArtistEl.textContent = `${track.artist} · ${track.providerLabel}`;
      if (dockArtEl) {
        dockArtEl.style.background = track.gradient;
        dockArtEl.textContent = track.glyph;
      }

      if (lyricsBoxEl) {
        lyricsBoxEl.innerHTML = track.lyrics
          .map(
            (line, i) => `
            <div class="lyric-line ${i === 1 ? '' : 'dim'}">
              <div class="lyric-orig">${line.orig}</div>
              ${showTrans ? `<div class="lyric-trans">${line.trans}</div>` : ''}
              ${showRoma ? `<div class="lyric-roma">${line.roma}</div>` : ''}
            </div>
          `
          )
          .join('');
      }
    }

    function renderTracks() {
      const list = getVisibleTracks();
      if (!list.some((t) => t.id === activeTrackId) && list.length > 0) {
        activeTrackId = list[0].id;
      }
      if (searchStatEl) {
        searchStatEl.textContent =
          pickMode === 'single'
            ? `单源直检 · ${list.length} 首曲目`
            : `SSE 并发聚合 · ${selectedProviders.size} 源 · ${list.length} 首去重`;
      }

      if (trackListEl) {
        trackListEl.innerHTML = list
          .map((t) => {
            const active = t.id === activeTrackId;
            return `
              <button type="button" class="wb-track-row ${active ? 'playing' : ''}" data-track="${t.id}">
                <span class="wb-art" style="background:${t.gradient}">${t.glyph}</span>
                <span style="min-width:0">
                  <div class="wb-track-title">${t.title}</div>
                  <div class="wb-track-artist">${t.artist} — ${t.album}</div>
                </span>
                <span class="wb-provider-tag">${t.providerLabel}</span>
                <span class="wb-dur">${t.duration}</span>
              </button>
            `;
          })
          .join('');

        trackListEl.querySelectorAll('.wb-track-row').forEach((row) => {
          row.addEventListener('click', () => {
            activeTrackId = row.dataset.track;
            isPlaying = true;
            progressPct = 14;
            syncPlayState();
            renderTracks();
          });
        });
      }

      const activeTrack = TRACKS.find((t) => t.id === activeTrackId) || TRACKS[0];
      renderInspector(activeTrack);
    }

    function syncSourcePills() {
      sourcePills.forEach((pill) => {
        pill.classList.toggle('active', selectedProviders.has(pill.dataset.provider));
      });
    }

    function syncPlayState() {
      if (dockPlayBtn) dockPlayBtn.textContent = isPlaying ? '❚❚' : '▶';
      if (dockEqEl) dockEqEl.classList.toggle('paused', !isPlaying);
    }

    pickModeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        pickMode = btn.dataset.pickMode;
        pickModeBtns.forEach((b) => b.classList.toggle('active', b === btn));
        if (pickMode === 'single') {
          const first = Array.from(selectedProviders)[0] || 'ytmusic';
          selectedProviders = new Set([first]);
        } else {
          selectedProviders = new Set(['ytmusic', 'qqmusic', 'netease', 'apple', 'bilibili', 'local']);
        }
        syncSourcePills();
        renderTracks();
      });
    });

    sourcePills.forEach((pill) => {
      pill.addEventListener('click', () => {
        const id = pill.dataset.provider;
        if (pickMode === 'single') {
          selectedProviders = new Set([id]);
        } else {
          if (selectedProviders.has(id) && selectedProviders.size > 1) {
            selectedProviders.delete(id);
          } else {
            selectedProviders.add(id);
          }
        }
        syncSourcePills();
        renderTracks();
      });
    });

    lyricChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        const layer = chip.dataset.layer;
        if (layer === 'trans') showTrans = !showTrans;
        if (layer === 'roma') showRoma = !showRoma;
        chip.classList.toggle('active', layer === 'trans' ? showTrans : showRoma);
        renderTracks();
      });
    });

    dockPlayBtn?.addEventListener('click', () => {
      isPlaying = !isPlaying;
      syncPlayState();
    });

    function stepTrack(delta) {
      const list = getVisibleTracks();
      if (!list.length) return;
      const idx = list.findIndex((t) => t.id === activeTrackId);
      const next = list[(idx + delta + list.length) % list.length];
      activeTrackId = next.id;
      progressPct = 10;
      isPlaying = true;
      syncPlayState();
      renderTracks();
    }

    dockPrevBtn?.addEventListener('click', () => stepTrack(-1));
    dockNextBtn?.addEventListener('click', () => stepTrack(1));

    window.setInterval(() => {
      if (!isPlaying) return;
      progressPct = (progressPct + 0.55) % 100;
      if (dockProgressEl) dockProgressEl.style.width = `${progressPct.toFixed(1)}%`;
    }, 450);

    syncSourcePills();
    syncPlayState();
    renderTracks();

    // Rust TUI mosaic cover + tabs
    const mosaic = document.getElementById('tuiArtGrid');
    if (mosaic) {
      const palette = [
        '#1f293d', '#2b3d59', '#3d5375', '#587199', '#7f96bd', '#a5b4fc',
        '#364156', '#4d5b75', '#68799c', '#98a6c4', '#26334a', '#1b2436',
      ];
      let cells = '';
      for (let i = 0; i < 64; i++) {
        const x = i % 8;
        const y = Math.floor(i / 8);
        const idx = (x * 3 + y * 5 + (x > 2 && x < 6 && y > 1 && y < 6 ? 5 : 0)) % palette.length;
        cells += `<span class="tui-art-cell" style="background:${palette[idx]}"></span>`;
      }
      mosaic.innerHTML = cells;
    }

    const tuiTabs = Array.from(document.querySelectorAll('.tui-tab'));
    const tuiListEl = document.getElementById('tuiDynamicList');
    const TUI_PANES = {
      queue: [
        ['▶ 01  Aimer — Ref:rain', '[ytmusic]  04:49', true],
        ['  02  周杰伦 — 晴天', '[qqmusic]  04:29', false],
        ['  03  YOASOBI — 夜に駆ける', '[netease]  04:21', false],
        ['  04  坂本龍一 — Merry Christmas Mr. Lawrence', '[local]    04:46', false],
        ['  05  宇多田ヒカル — First Love (2022 Mix)', '[apple]    04:17', false],
      ],
      search: [
        ['/ query: "Aimer"   models: ytmusic, qqmusic, netease', 'SSE 210ms', true],
        ['  ● Ref:rain — Aimer', 'ytmusic · 256k Opus', false],
        ['  ○ 残響散歌 — Aimer', 'netease · LRC+Roma', false],
        ['  ○ カタオモイ — Aimer', 'qqmusic · FLAC', false],
        ['  ○ 蝶々結び — Aimer', 'apple · 600px Art', false],
      ],
      lyrics: [
        ['  [01:12.40] いつか降った雨の匂いを', '原词', false],
        ['▶ [01:18.90] まだ覚えてる 窓辺の余白に', '当前行', true],
        ['            仍清晰记得 停留在窗边的留白里', '译文', false],
        ['            mada oboeteru madobe no yohaku ni', '罗马音', false],
        ['  [01:26.15] ただ静かに 季節がほどけていく', 'LRCLIB', false],
      ],
    };

    function renderTuiPane(key) {
      const rows = TUI_PANES[key] || TUI_PANES.queue;
      if (!tuiListEl) return;
      tuiListEl.innerHTML = rows
        .map(
          ([left, right, sel]) =>
            `<div class="tui-row ${sel ? 'selected' : ''}"><span>${left}</span><span>${right}</span></div>`
        )
        .join('');
    }

    tuiTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        tuiTabs.forEach((t) => t.classList.toggle('active', t === tab));
        renderTuiPane(tab.dataset.tuiTab);
      });
    });

    renderTuiPane('queue');
  }

  function initDualDeckViz() {
    const barA = document.getElementById('deckBarA');
    const barB = document.getElementById('deckBarB');
    const labelEl = document.getElementById('deckStatusText');
    const triggerBtn = document.getElementById('triggerCrossfadeBtn');
    if (!barA || !barB || !triggerBtn) return;

    let phase = 0; // 0 = Deck A active, 1 = Deck B active
    let animating = false;

    function runCrossfade() {
      if (animating) return;
      animating = true;
      const fromA = phase === 0;
      const start = performance.now();
      const duration = 2500;

      if (labelEl) {
        labelEl.textContent = fromA
          ? 'Deck A → Deck B 等功率交叉淡化中 (2.5s)…'
          : 'Deck B → Deck A 等功率交叉淡化中 (2.5s)…';
      }

      function tick(now) {
        const t = Math.min(1, (now - start) / duration);
        // Equal-power cos/sin curve
        const outGain = Math.cos(t * Math.PI * 0.5);
        const inGain = Math.sin(t * Math.PI * 0.5);
        const valA = fromA ? outGain : inGain;
        const valB = fromA ? inGain : outGain;

        barA.style.width = `${Math.round(valA * 100)}%`;
        barB.style.width = `${Math.round(valB * 100)}%`;

        if (t < 1) {
          requestAnimationFrame(tick);
        } else {
          phase = fromA ? 1 : 0;
          animating = false;
          if (labelEl) {
            labelEl.textContent =
              phase === 0
                ? 'Deck A 播放中 · 响度归一化已启用 (-14 LUFS)'
                : 'Deck B 播放中 · 响度归一化已启用 (-14 LUFS)';
          }
        }
      }

      requestAnimationFrame(tick);
    }

    triggerBtn.addEventListener('click', runCrossfade);
  }

  function initCliTabs() {
    const tabs = Array.from(document.querySelectorAll('.cli-tab'));
    const codeEl = document.getElementById('cliCodeBlock');
    const copyBtn = document.getElementById('copyCliBtn');
    let currentKey = 'quick';

    function render(key) {
      currentKey = key;
      if (codeEl) codeEl.textContent = CLI_SNIPPETS[key] || CLI_SNIPPETS.quick;
    }

    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        tabs.forEach((t) => t.classList.toggle('active', t === tab));
        render(tab.dataset.cli);
      });
    });

    copyBtn?.addEventListener('click', async () => {
      const text = CLI_SNIPPETS[currentKey] || '';
      try {
        await navigator.clipboard.writeText(text);
        const prev = copyBtn.textContent;
        copyBtn.textContent = '已复制 ✓';
        setTimeout(() => {
          copyBtn.textContent = prev;
        }, 1600);
      } catch {
        copyBtn.textContent = '请手动复制';
      }
    });

    render('quick');
  }

  function initReveal() {
    const items = Array.from(document.querySelectorAll('.reveal'));
    if (!('IntersectionObserver' in window)) {
      items.forEach((el) => el.classList.add('visible'));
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
      { threshold: 0.12 }
    );
    items.forEach((el) => io.observe(el));
  }

  document.addEventListener('DOMContentLoaded', () => {
    initSky();
    initWorkbench();
    initDualDeckViz();
    initCliTabs();
    initReveal();
  });
})();
