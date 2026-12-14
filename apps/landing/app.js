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
      isrc: 'JPES01800124',
      bpm: '74 BPM',
      quality: 'Opus 256k',
      gradient: 'linear-gradient(135deg, #4f6d8c 0%, #26394d 100%)',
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
      isrc: 'TWK970300503',
      bpm: '69 BPM',
      quality: 'FLAC · 96kHz',
      gradient: 'linear-gradient(135deg, #c7966f 0%, #7d5b49 100%)',
      glyph: '晴',
      lyrics: [
        {
          orig: '故事的小黄花 从出生那年就飘着',
          trans: 'QQ音乐 × 网易云双源聚合去重',
          roma: 'gu shi de xiao huang hua cong chu sheng na nian jiu piao zhe',
        },
        {
          orig: '童年的荡秋千 随记忆一直晃到现在',
          trans: '同步挂载高清专辑封面与热门评论',
          roma: 'tong nian de dang qiu qian sui ji yi yi zhi huang dao xian zai',
        },
        {
          orig: '刮风这天 我试过握着你手',
          trans: '一键收藏至跨平台本地歌单',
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
      isrc: 'JPU901903771',
      bpm: '130 BPM',
      quality: 'Lossless · LRC+',
      gradient: 'linear-gradient(135deg, #7e5d91 0%, #372d54 100%)',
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
      isrc: 'JPTO09901010',
      bpm: '91 BPM',
      quality: 'AAC · 600px Art',
      gradient: 'linear-gradient(135deg, #64829e 0%, #344d66 100%)',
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
      title: 'Merry Christmas Mr. Lawrence',
      artist: '坂本龍一',
      album: '1996 (Local FLAC)',
      provider: 'local',
      providerLabel: '本地 FLAC',
      duration: '04:46',
      isrc: 'JPM009600112',
      bpm: '96 BPM',
      quality: '24bit · Range 206',
      gradient: 'linear-gradient(135deg, #6b84a3 0%, #24344d 100%)',
      glyph: '坂',
      lyrics: [
        {
          orig: 'Local FLAC · HTTP Range 206 零转码直出',
          trans: '自动扫描本地 .lrc 与 music-metadata 元数据',
          roma: 'local flac · wav · opus · navidrome / opensubsonic',
        },
        {
          orig: '与云端音源平等共处同一队列与歌单',
          trans: '支持双卡座 Web Audio 响度归一化与无爆音淡入淡出',
          roma: 'dual-deck equal-power crossfade engine',
        },
      ],
    },
  ];

  const CLI_SNIPPETS = {
    quick: `# 克隆仓库并启动开发模式 (需 Node.js >= 22.5.0)
git clone https://github.com/DntRain/M3Music.git
cd M3Music
npm install
npm run dev`,
    desktop: `# 一键构建并启动 Electron 原生桌面端
npm run desktop

# Linux 桌面集成 (安装 m3 命令、图标与 MPRIS 媒体键桥接)
./scripts/install-linux-desktop.sh`,
    tui: `# 编译并运行原生 Rust 终端客户端 (ratatui + mpv IPC)
# 直接复用 ~/.config/rmpc/theme.ron 配色主题
npm run build:tui
./apps/tui/target/release/m3-tui`,
    server: `# 构建产物并以单端口生产模式运行 (默认 :3333，零外部数据库)
npm run build
npm run start

# 校验类型与 48 项服务端测试
npm run typecheck && npm test`,
  };

  function initHeroWindow() {
    let pickMode = 'multi';
    let selected = new Set(['ytmusic', 'qqmusic', 'netease', 'apple', 'local']);
    let activeId = TRACKS[0].id;
    let isPlaying = true;
    let progress = 38;
    let showTrans = true;
    let showRoma = true;

    const modeBtns = Array.from(document.querySelectorAll('.win-mode-btn'));
    const sourceBtns = Array.from(document.querySelectorAll('.source-btn'));
    const trackListEl = document.getElementById('heroTrackList');
    const statEl = document.getElementById('heroSearchStat');
    const lyricsEl = document.getElementById('heroLyrics');
    const layerBtns = Array.from(document.querySelectorAll('.layer-btn'));

    const metaIsrc = document.getElementById('metaIsrc');
    const metaBpm = document.getElementById('metaBpm');
    const metaQuality = document.getElementById('metaQuality');
    const metaSource = document.getElementById('metaSource');

    const dockArt = document.getElementById('dockArt');
    const dockTitle = document.getElementById('dockTitle');
    const dockSub = document.getElementById('dockSub');
    const dockProgress = document.getElementById('dockProgress');
    const dockPlay = document.getElementById('dockPlay');
    const dockPrev = document.getElementById('dockPrev');
    const dockNext = document.getElementById('dockNext');
    const dockEq = document.getElementById('dockEq');
    const chipNow = document.getElementById('chipNowPlaying');

    function visibleTracks() {
      return TRACKS.filter((t) => selected.has(t.provider));
    }

    function renderInspector(track) {
      if (!track) return;
      if (metaIsrc) metaIsrc.textContent = track.isrc;
      if (metaBpm) metaBpm.textContent = track.bpm;
      if (metaQuality) metaQuality.textContent = track.quality;
      if (metaSource) metaSource.textContent = track.providerLabel;

      if (dockArt) {
        dockArt.style.background = track.gradient;
        dockArt.textContent = track.glyph;
      }
      if (dockTitle) dockTitle.textContent = track.title;
      if (dockSub) dockSub.textContent = `${track.artist} · ${track.providerLabel}`;
      if (chipNow) chipNow.textContent = `正在播放 · ${track.artist} — ${track.title}`;

      if (lyricsEl) {
        lyricsEl.innerHTML = track.lyrics
          .map(
            (line, i) => `
            <div class="lyric-item ${i === 1 ? '' : 'dim'}">
              <div class="lyric-o">${line.orig}</div>
              ${showTrans ? `<div class="lyric-t">${line.trans}</div>` : ''}
              ${showRoma ? `<div class="lyric-r">${line.roma}</div>` : ''}
            </div>
          `
          )
          .join('');
      }
    }

    function render() {
      const list = visibleTracks();
      if (!list.some((t) => t.id === activeId) && list.length > 0) {
        activeId = list[0].id;
      }

      if (statEl) {
        statEl.textContent =
          pickMode === 'single'
            ? `单源直检 · ${list.length} 首`
            : `SSE 聚合 · ${selected.size} 源`;
      }

      if (trackListEl) {
        trackListEl.innerHTML = list
          .map((t) => {
            const active = t.id === activeId;
            return `
              <button type="button" class="track-row ${active ? 'playing' : ''}" data-track="${t.id}">
                <span class="art-tile" style="background:${t.gradient}">${t.glyph}</span>
                <span style="min-width:0">
                  <div class="track-title">${t.title}</div>
                  <div class="track-sub">${t.artist} · ${t.album}</div>
                </span>
                <span class="provider-pill">${t.providerLabel}</span>
                <span class="track-dur">${t.duration}</span>
              </button>
            `;
          })
          .join('');

        trackListEl.querySelectorAll('.track-row').forEach((row) => {
          row.addEventListener('click', () => {
            activeId = row.dataset.track;
            isPlaying = true;
            progress = 12;
            syncPlay();
            render();
          });
        });
      }

      renderInspector(TRACKS.find((t) => t.id === activeId) || TRACKS[0]);
    }

    function syncSourceBtns() {
      sourceBtns.forEach((btn) => {
        btn.classList.toggle('active', selected.has(btn.dataset.provider));
      });
    }

    function syncPlay() {
      if (dockPlay) dockPlay.textContent = isPlaying ? '❚❚' : '▶';
      if (dockEq) dockEq.classList.toggle('paused', !isPlaying);
    }

    modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        pickMode = btn.dataset.mode;
        modeBtns.forEach((b) => b.classList.toggle('active', b === btn));
        if (pickMode === 'single') {
          const first = Array.from(selected)[0] || 'ytmusic';
          selected = new Set([first]);
        } else {
          selected = new Set(['ytmusic', 'qqmusic', 'netease', 'apple', 'local']);
        }
        syncSourceBtns();
        render();
      });
    });

    sourceBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.provider;
        if (pickMode === 'single') {
          selected = new Set([id]);
        } else if (selected.has(id) && selected.size > 1) {
          selected.delete(id);
        } else {
          selected.add(id);
        }
        syncSourceBtns();
        render();
      });
    });

    layerBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const layer = btn.dataset.layer;
        if (layer === 'trans') showTrans = !showTrans;
        if (layer === 'roma') showRoma = !showRoma;
        btn.classList.toggle('active', layer === 'trans' ? showTrans : showRoma);
        render();
      });
    });

    dockPlay?.addEventListener('click', () => {
      isPlaying = !isPlaying;
      syncPlay();
    });

    function step(delta) {
      const list = visibleTracks();
      if (!list.length) return;
      const idx = list.findIndex((t) => t.id === activeId);
      activeId = list[(idx + delta + list.length) % list.length].id;
      progress = 10;
      isPlaying = true;
      syncPlay();
      render();
    }

    dockPrev?.addEventListener('click', () => step(-1));
    dockNext?.addEventListener('click', () => step(1));

    window.setInterval(() => {
      if (!isPlaying) return;
      progress = (progress + 0.5) % 100;
      if (dockProgress) dockProgress.style.width = `${progress.toFixed(1)}%`;
    }, 450);

    syncSourceBtns();
    syncPlay();
    render();
  }

  function initStorySteps() {
    const steps = Array.from(document.querySelectorAll('.story-step'));
    const panes = Array.from(document.querySelectorAll('.story-pane'));
    if (!steps.length) return;

    function activate(idx) {
      steps.forEach((s, i) => s.classList.toggle('active', i === idx));
      panes.forEach((p, i) => p.classList.toggle('active', i === idx));
    }

    steps.forEach((step, idx) => {
      step.addEventListener('click', () => activate(idx));
    });
  }

  function initSkyDemo() {
    const box = document.getElementById('skyDemoVisual');
    const slider = document.getElementById('skyHourRange');
    const clock = document.getElementById('skyDemoClock');
    const label = document.getElementById('skyDemoBadge');
    const chipSky = document.getElementById('chipSkyPhase');
    if (!box || !slider) return;

    function resolve(h) {
      if (h >= 5.5 && h < 8.5) {
        return {
          name: '拂晓微光',
          bg: 'linear-gradient(180deg, #6d81a0 0%, #a2aec2 52%, #e0c7bf 100%)',
        };
      }
      if (h >= 8.5 && h < 15.5) {
        return {
          name: '晴岚午空',
          bg: 'linear-gradient(180deg, #5e84ad 0%, #8fb1cd 54%, #c9dbe5 100%)',
        };
      }
      if (h >= 15.5 && h < 18.8) {
        return {
          name: '暖金暮光',
          bg: 'linear-gradient(180deg, #5c7596 0%, #9fa6b5 48%, #dfb892 100%)',
        };
      }
      if (h >= 18.8 && h < 21.2) {
        return {
          name: '黄昏晚霞',
          bg: 'linear-gradient(180deg, #1b2438 0%, #34405c 54%, #6a535e 100%)',
        };
      }
      return {
        name: '静谧星空',
        bg: 'linear-gradient(180deg, #0f1624 0%, #1c283e 58%, #2e3d56 100%)',
      };
    }

    function update(val) {
      const h = Math.floor(val);
      const m = Math.floor((val - h) * 60);
      const hhmm = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      const r = resolve(val);
      box.style.background = r.bg;
      if (clock) clock.textContent = hhmm;
      if (label) label.textContent = r.name;
      if (chipSky) chipSky.textContent = `${r.name} · ${hhmm} · Open-Meteo`;
    }

    const now = new Date();
    const initial = now.getHours() + now.getMinutes() / 60;
    slider.value = String(initial.toFixed(1));
    update(initial);

    slider.addEventListener('input', () => update(parseFloat(slider.value)));
  }

  function initCrossfade() {
    const barA = document.getElementById('deckA');
    const barB = document.getElementById('deckB');
    const status = document.getElementById('deckStatus');
    const btn = document.getElementById('crossfadeBtn');
    if (!barA || !barB || !btn) return;

    let onA = true;
    let busy = false;

    btn.addEventListener('click', () => {
      if (busy) return;
      busy = true;
      const fromA = onA;
      const t0 = performance.now();
      const dur = 2500;
      if (status) status.textContent = fromA ? 'Deck A → Deck B 等功率叠化中…' : 'Deck B → Deck A 等功率叠化中…';

      function frame(now) {
        const t = Math.min(1, (now - t0) / dur);
        const outG = Math.cos(t * Math.PI * 0.5);
        const inG = Math.sin(t * Math.PI * 0.5);
        barA.style.width = `${Math.round((fromA ? outG : inG) * 100)}%`;
        barB.style.width = `${Math.round((fromA ? inG : outG) * 100)}%`;
        if (t < 1) {
          requestAnimationFrame(frame);
        } else {
          onA = !fromA;
          busy = false;
          if (status) {
            status.textContent = onA
              ? 'Deck A 播放中 · -14 LUFS 归一化'
              : 'Deck B 播放中 · -14 LUFS 归一化';
          }
        }
      }

      requestAnimationFrame(frame);
    });
  }

  function initTuiArt() {
    const grid = document.getElementById('tuiMiniArt');
    if (!grid) return;
    const colors = [
      '#1e293b', '#2b3e5a', '#435e82', '#6483ab', '#96d0ff', '#cbd5f5',
      '#334155', '#475569', '#5a6e8c', '#829bc0',
    ];
    let html = '';
    for (let i = 0; i < 36; i++) {
      const c = colors[(i * 3 + Math.floor(i / 6) * 2) % colors.length];
      html += `<span style="background:${c}"></span>`;
    }
    grid.innerHTML = html;
  }

  function initCli() {
    const tabs = Array.from(document.querySelectorAll('.cli-tab'));
    const code = document.getElementById('cliCode');
    const copy = document.getElementById('cliCopyBtn');
    let cur = 'quick';

    function render(key) {
      cur = key;
      if (code) code.textContent = CLI_SNIPPETS[key] || CLI_SNIPPETS.quick;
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
        copy.textContent = '请手动复制';
      }
    });

    render('quick');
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
    initStorySteps();
    initSkyDemo();
    initCrossfade();
    initTuiArt();
    initCli();
    initReveal();
  });
})();
