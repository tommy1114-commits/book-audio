(function () {
  'use strict';

  const { MOVE_META } = window.CubeEngine;
  const { STAGES, getStageById, getScenariosByStage, getScenarioById, createInitialCube, computeSnapshots } = window.CubeData;
  const Cube3D = window.Cube3D;

  let home3DController = null;

  function cleanupHome3D() {
    if (home3DController) {
      home3DController.destroy();
      home3DController = null;
    }
  }

  const STICKER_HEX = {
    Y: '#FACC15',
    W: '#F8FAFC',
    R: '#EF4444',
    O: '#F97316',
    B: '#2563EB',
    G: '#16A34A',
    MUTED: '#E2E8F0'
  };

  // App state
  const state = {
    view: 'home',       // 'home' | 'stage' | 'player'
    stageId: null,
    scenarioId: null,
    stepIdx: 0,         // 0 = 怎麼拿, 1..len = 執行 timeline[stepIdx-1], len+1 = 轉完看哪裡
    snapshots: [],
    supplementOpen: false
  };

  const mainEl = document.getElementById('app-main');
  const topbarTitleEl = document.getElementById('topbar-title');
  const btnHome = document.getElementById('btn-home');
  const btnLegend = document.getElementById('btn-legend');
  const legendModal = document.getElementById('legend-modal');
  const btnCloseLegend = document.getElementById('btn-close-legend');
  const legendGrid = document.getElementById('legend-grid');

  // ==================== SVG RENDERERS ====================

  /**
   * Render top-down 3x3 + outer 4 side strips SVG.
   * @param {Cube} cube
   * @param {Object} opts { size, viewMode: 'cross'|'oll'|'pll', activeStep, compact }
   */
  function renderTopDownSVG(cube, opts) {
    const size = (opts && opts.size) || 228;
    const viewMode = (opts && opts.viewMode) || 'oll';
    const activeStep = (opts && opts.activeStep) || null;
    const v = cube.getTopView();

    // Coordinate system 220 x 220
    // Outer margin: 14, side strip thickness: 18, gap: 4, inner 3x3 cell: 48 (3*48 = 144)
    // Total: 14 + 18 + 4 + 144 + 4 + 18 + 14 = 216 -> center at 220
    const off = 16;
    const strip = 17;
    const gap = 4;
    const cell = 48;
    const innerStart = off + strip + gap; // 37
    const innerEnd = innerStart + cell * 3; // 181

    function topFill(col, r, c) {
      if (viewMode === 'pll') return STICKER_HEX[col] || STICKER_HEX.MUTED;
      if (viewMode === 'cross') {
        const isEdgeOrCenter = (r === 1 || c === 1);
        if (!isEdgeOrCenter) return STICKER_HEX.MUTED;
        return col === 'Y' ? STICKER_HEX.Y : STICKER_HEX.MUTED;
      }
      // oll
      return col === 'Y' ? STICKER_HEX.Y : STICKER_HEX.MUTED;
    }

    function sideFill(col, isEdgePos) {
      if (viewMode === 'pll') return STICKER_HEX[col] || STICKER_HEX.MUTED;
      if (viewMode === 'cross') {
        if (isEdgePos && col === 'Y') return STICKER_HEX.Y;
        return null;
      }
      return col === 'Y' ? STICKER_HEX.Y : null;
    }

    let svg = `<svg class="cube-svg" width="${size}" height="${size}" viewBox="0 0 220 220" role="img" aria-label="魔術方塊頂面與側邊圖示">`;

    // Dark cube base behind 3x3
    svg += `<rect x="${innerStart - 4}" y="${innerStart - 4}" width="${cell * 3 + 8}" height="${cell * 3 + 8}" rx="10" fill="#1E293B"/>`;

    // Inner 3x3 cells
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const x = innerStart + c * cell + 2;
        const y = innerStart + r * cell + 2;
        const fill = topFill(v.top[r][c], r, c);
        svg += `<rect x="${x}" y="${y}" width="${cell - 4}" height="${cell - 4}" rx="6" fill="${fill}" stroke="#1E293B" stroke-width="2"/>`;
      }
    }

    // Back strip (top)
    for (let c = 0; c < 3; c++) {
      const f = sideFill(v.back[c], c === 1);
      if (f) {
        const x = innerStart + c * cell + 4;
        const y = off;
        svg += `<rect x="${x}" y="${y}" width="${cell - 8}" height="${strip}" rx="4" fill="${f}" stroke="#1E293B" stroke-width="1.8"/>`;
      }
    }
    // Front strip (bottom)
    for (let c = 0; c < 3; c++) {
      const f = sideFill(v.front[c], c === 1);
      if (f) {
        const x = innerStart + c * cell + 4;
        const y = innerEnd + gap;
        svg += `<rect x="${x}" y="${y}" width="${cell - 8}" height="${strip}" rx="4" fill="${f}" stroke="#1E293B" stroke-width="1.8"/>`;
      }
    }
    // Left strip
    for (let r = 0; r < 3; r++) {
      const f = sideFill(v.left[r], r === 1);
      if (f) {
        const x = off;
        const y = innerStart + r * cell + 4;
        svg += `<rect x="${x}" y="${y}" width="${strip}" height="${cell - 8}" rx="4" fill="${f}" stroke="#1E293B" stroke-width="1.8"/>`;
      }
    }
    // Right strip
    for (let r = 0; r < 3; r++) {
      const f = sideFill(v.right[r], r === 1);
      if (f) {
        const x = innerEnd + gap;
        const y = innerStart + r * cell + 4;
        svg += `<rect x="${x}" y="${y}" width="${strip}" height="${cell - 8}" rx="4" fill="${f}" stroke="#1E293B" stroke-width="1.8"/>`;
      }
    }

    // Active move layer highlight + directional arrow overlay
    if (activeStep && activeStep.type === 'move') {
      svg += renderMoveOverlay(activeStep.move, innerStart, innerEnd, cell);
    } else if (activeStep && activeStep.type === 'reorient') {
      svg += renderReorientOverlay(activeStep.rot);
    }

    svg += '</svg>';
    return svg;
  }

  function renderMoveOverlay(digit, innerStart, innerEnd, cell) {
    const color = digit === '5' ? '#D97706' : '#DC2626';
    const bandFill = digit === '5' ? 'rgba(217, 119, 6, 0.22)' : 'rgba(220, 38, 38, 0.22)';
    const midX = innerStart + cell * 1.5;
    const midY = innerStart + cell * 1.5;
    const leftX = innerStart + cell * 0.5;
    const rightX = innerStart + cell * 2.5;
    const frontY = innerStart + cell * 2.5;

    let g = `<defs>
      <marker id="arr-${digit}" viewBox="0 0 12 12" refX="7" refY="6" markerWidth="6.5" markerHeight="6.5" orient="auto">
        <path d="M1,1 L11,6 L1,11 L3.4,6 Z" fill="${color}"/>
      </marker>
    </defs>`;

    if (digit === '4' || digit === '1') {
      // Right layer
      g += `<rect x="${innerStart + cell * 2}" y="${innerStart - 4}" width="${cell + 4}" height="${cell * 3 + 8}" rx="8" fill="${bandFill}" stroke="${color}" stroke-width="3"/>`;
      const y1 = digit === '4' ? innerEnd - 14 : innerStart + 14;
      const y2 = digit === '4' ? innerStart + 14 : innerEnd - 14;
      g += `<line x1="${rightX}" y1="${y1}" x2="${rightX}" y2="${y2}" stroke="#FFFFFF" stroke-width="9" stroke-linecap="round" opacity="0.88"/>`;
      g += `<line x1="${rightX}" y1="${y1}" x2="${rightX}" y2="${y2}" stroke="${color}" stroke-width="5" stroke-linecap="round" marker-end="url(#arr-${digit})"/>`;
    } else if (digit === '7' || digit === '8') {
      // Left layer
      g += `<rect x="${innerStart - 4}" y="${innerStart - 4}" width="${cell + 4}" height="${cell * 3 + 8}" rx="8" fill="${bandFill}" stroke="${color}" stroke-width="3"/>`;
      const y1 = digit === '8' ? innerEnd - 14 : innerStart + 14;
      const y2 = digit === '8' ? innerStart + 14 : innerEnd - 14;
      g += `<line x1="${leftX}" y1="${y1}" x2="${leftX}" y2="${y2}" stroke="#FFFFFF" stroke-width="9" stroke-linecap="round" opacity="0.88"/>`;
      g += `<line x1="${leftX}" y1="${y1}" x2="${leftX}" y2="${y2}" stroke="${color}" stroke-width="5" stroke-linecap="round" marker-end="url(#arr-${digit})"/>`;
    } else if (digit === '2' || digit === '5') {
      // Top layer U (2 = CW -> front goes left) / U' (5 = CCW -> front goes right)
      g += `<rect x="${innerStart - 4}" y="${innerStart - 4}" width="${cell * 3 + 8}" height="${cell * 3 + 8}" rx="10" fill="${bandFill}" stroke="${color}" stroke-width="3"/>`;
      // Curved arrow on front-ish/top-ish arc + clear horizontal sense
      const pathD = digit === '2'
        ? `M ${midX + 44} ${midY + 26} A 50 50 0 0 1 ${midX - 42} ${midY + 28}`
        : `M ${midX - 44} ${midY + 26} A 50 50 0 0 0 ${midX + 42} ${midY + 28}`;
      const pathTop = digit === '2'
        ? `M ${midX - 42} ${midY - 26} A 50 50 0 0 1 ${midX + 40} ${midY - 28}`
        : `M ${midX + 42} ${midY - 26} A 50 50 0 0 0 ${midX - 40} ${midY - 28}`;
      g += `<path d="${pathD}" fill="none" stroke="#FFFFFF" stroke-width="9" stroke-linecap="round" opacity="0.9"/>`;
      g += `<path d="${pathD}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" marker-end="url(#arr-${digit})"/>`;
      g += `<path d="${pathTop}" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round" opacity="0.85"/>`;
      g += `<path d="${pathTop}" fill="none" stroke="${color}" stroke-width="4.2" stroke-linecap="round" marker-end="url(#arr-${digit})"/>`;
    } else if (digit === '6' || digit === '3') {
      // Front layer F (6 = CW -> top moves right) / F' (3 = CCW -> top moves left)
      g += `<rect x="${innerStart - 4}" y="${innerStart + cell * 2}" width="${cell * 3 + 8}" height="${cell + 4}" rx="8" fill="${bandFill}" stroke="${color}" stroke-width="3"/>`;
      const x1 = digit === '6' ? innerStart + 16 : innerEnd - 16;
      const x2 = digit === '6' ? innerEnd - 16 : innerStart + 16;
      g += `<line x1="${x1}" y1="${frontY}" x2="${x2}" y2="${frontY}" stroke="#FFFFFF" stroke-width="9" stroke-linecap="round" opacity="0.88"/>`;
      g += `<line x1="${x1}" y1="${frontY}" x2="${x2}" y2="${frontY}" stroke="${color}" stroke-width="5" stroke-linecap="round" marker-end="url(#arr-${digit})"/>`;
    }

    // Center badge with current digit for instant glance
    g += `<g>
      <circle cx="${midX}" cy="${midY}" r="18" fill="${color}" stroke="#FFFFFF" stroke-width="3"/>
      <text x="${midX}" y="${midY + 6.5}" text-anchor="middle" fill="#FFFFFF" font-size="19" font-weight="900" font-family="sans-serif">${digit}</text>
    </g>`;

    return g;
  }

  function renderReorientOverlay(rot) {
    const color = '#D97706';
    const label = rot === 'y2' ? '整顆轉 180°' : (rot === "y'" ? '整顆逆轉 90°' : '整顆順轉 90°');
    const arc = rot === "y'"
      ? 'M 176 110 A 66 66 0 0 0 110 44'
      : 'M 44 110 A 66 66 0 0 1 176 110';
    return `<defs>
      <marker id="arr-rot" viewBox="0 0 12 12" refX="7" refY="6" markerWidth="6.5" markerHeight="6.5" orient="auto">
        <path d="M1,1 L11,6 L1,11 L3.4,6 Z" fill="${color}"/>
      </marker>
    </defs>
    <rect x="28" y="28" width="164" height="164" rx="16" fill="rgba(254, 243, 199, 0.35)" stroke="${color}" stroke-width="3" stroke-dasharray="8 5"/>
    <path d="${arc}" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round" opacity="0.9"/>
    <path d="${arc}" fill="none" stroke="${color}" stroke-width="4.5" stroke-linecap="round" marker-end="url(#arr-rot)"/>
    <rect x="52" y="96" width="116" height="28" rx="14" fill="${color}" stroke="#FFFFFF" stroke-width="2.5"/>
    <text x="110" y="114.5" text-anchor="middle" fill="#FFFFFF" font-size="13" font-weight="900" font-family="sans-serif">${label}</text>`;
  }

  /**
   * Render 4 side-face 3x3 grids (Front, Left, Right, Back) with explicit detection of:
   * - Full 3-in-a-row bar (完整面)
   * - 2-sticker connected block on left or right (左 2 連色 / 右 2 連色)
   * - Same-color headlights (同色雙眼)
   */
  function renderSideViewsHTML(cube, opts) {
    const sides = cube.getSideViews();
    const order = [
      { key: 'front', label: '正面', isFront: true },
      { key: 'left',  label: '左面', isFront: false },
      { key: 'right', label: '右面', isFront: false },
      { key: 'back',  label: '背面', isFront: false }
    ];

    function classifyTopRow(arr) {
      const a = arr[0], b = arr[1], c = arr[2];
      if (a === b && b === c) return { cls: 'full', text: '整排完整' };
      if (a === b) return { cls: 'pair', text: '左 2 連色' };
      if (b === c) return { cls: 'pair', text: '右 2 連色' };
      if (a === c) return { cls: 'hl', text: '同色雙眼' };
      return { cls: 'none', text: '無連色' };
    }

    function miniFaceSVG(arr, tag) {
      const cSize = 18;
      const gap = 2;
      const pad = 4;
      const total = pad * 2 + cSize * 3 + gap * 2; // 66
      let s = `<svg width="62" height="62" viewBox="0 0 ${total} ${total}" aria-hidden="true">`;
      s += `<rect x="0" y="0" width="${total}" height="${total}" rx="6" fill="#1E293B"/>`;
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const x = pad + c * (cSize + gap);
          const y = pad + r * (cSize + gap);
          const fill = STICKER_HEX[arr[r * 3 + c]] || '#CBD5E1';
          const opacity = r === 0 ? '1' : '0.45';
          s += `<rect x="${x}" y="${y}" width="${cSize}" height="${cSize}" rx="3" fill="${fill}" opacity="${opacity}"/>`;
        }
      }
      // Highlight connected 2-block or full 3-block on top row!
      if (tag.text === '整排完整') {
        s += `<rect x="${pad - 1.5}" y="${pad - 1.5}" width="${cSize * 3 + gap * 2 + 3}" height="${cSize + 3}" rx="4" fill="none" stroke="#10B981" stroke-width="2.5"/>`;
      } else if (tag.text === '左 2 連色') {
        s += `<rect x="${pad - 1.5}" y="${pad - 1.5}" width="${cSize * 2 + gap + 3}" height="${cSize + 3}" rx="4" fill="none" stroke="#F59E0B" stroke-width="2.5"/>`;
      } else if (tag.text === '右 2 連色') {
        s += `<rect x="${pad + cSize + gap - 1.5}" y="${pad - 1.5}" width="${cSize * 2 + gap + 3}" height="${cSize + 3}" rx="4" fill="none" stroke="#F59E0B" stroke-width="2.5"/>`;
      }
      s += '</svg>';
      return s;
    }

    const title = (opts && opts.title) || '四面側面展開圖（亮色為第三層頂排）';
    const items = order.map((o) => {
      const arr = sides[o.key];
      const tag = classifyTopRow(arr);
      return `<div class="side-face-item ${o.isFront ? 'is-front' : ''}">
        <span class="side-face-label">${o.label}</span>
        ${miniFaceSVG(arr, tag)}
        <span class="side-face-tag ${tag.cls}">${tag.text}</span>
      </div>`;
    }).join('');

    return `<div class="side-views-box">
      <div class="side-views-title"><span>${title}</span></div>
      <div class="side-views-row">${items}</div>
    </div>`;
  }

  function fiveBadgeHTML(count) {
    const cls = count === 0 ? 'zero' : 'low';
    return `<span class="five-badge ${cls}">使用 ${count} 次 5</span>`;
  }

  function renderStageMiniIcon(stageId) {
    let scId = 's1-line';
    let mode = 'cross';
    if (stageId === 'stage2') { scId = 's2-headlights'; mode = 'oll'; }
    else if (stageId === 'shortcut') { scId = 'sc-jb'; mode = 'pll'; }
    else if (stageId === 'stage3') { scId = 's3-one-hl'; mode = 'pll'; }
    else if (stageId === 'stage4') { scId = 's4-cw'; mode = 'pll'; }
    const sc = getScenarioById(scId);
    const cube = createInitialCube(sc);
    return `<div class="stage-mini-svg">${renderTopDownSVG(cube, { size: 54, viewMode: mode })}</div>`;
  }

  // ==================== LEGEND MODAL ====================
  function renderLegendItems(container) {
    const order = ['1', '5', '2', '6', '3', '7', '4', '8'];
    container.innerHTML = order.map((d) => {
      const m = MOVE_META[d];
      return `<div class="legend-item ${m.isFive ? 'is-five' : ''}">
        <div class="legend-num">${m.num}</div>
        <div class="legend-info">
          <div class="legend-desc">${m.desc}</div>
          <div class="legend-letter">${m.name}（${m.letter}）</div>
        </div>
      </div>`;
    }).join('');
  }

  function openLegend() {
    legendModal.classList.remove('hidden');
  }

  function closeLegend() {
    legendModal.classList.add('hidden');
  }

  // ==================== VIEWS ====================

  function renderHome() {
    cleanupHome3D();
    topbarTitleEl.textContent = '第三層還原教學';
    mainEl.classList.remove('has-bottom-bar');

    const stageCards = STAGES.map((st) => {
      const isSc = st.id === 'shortcut';
      return `<button class="stage-card ${isSc ? 'is-shortcut' : ''}" type="button" data-open-stage="${st.id}">
        ${renderStageMiniIcon(st.id)}
        <div class="stage-card-body">
          <div class="stage-card-top">
            <span class="stage-tag">${st.shortTitle}</span>
            <span class="step-count-pill">${st.countLabel}</span>
          </div>
          <div class="stage-card-title">${st.title}</div>
          <p class="stage-card-sub">${st.subtitle}</p>
        </div>
        <svg class="stage-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 18l6-6-6-6" />
        </svg>
      </button>`;
    }).join('');

    mainEl.innerHTML = `
      <section class="hero-card">
        <span class="hero-eyebrow">✨ 極致少 5 版 · 手機單步跟轉</span>
        <h1>三階魔術方塊・第三層還原教學</h1>
        <p>白底與第一、二層已完成？直接點選你卡住的階段，照著「下一步」逐下 90° 跟轉！</p>
      </section>

      <section class="home-3d-card" aria-label="立體 3×3 魔術方塊預覽">
        <div id="home-3d-mount"></div>
      </section>

      <div class="section-heading">
        <span>直接選擇目前階段</span>
        <span>共 21 種已驗證情境</span>
      </div>
      <div class="stage-list">${stageCards}</div>

      <section class="home-legend-card">
        <h2>數字 1～8 旋轉速查（數字為主，字母為輔）</h2>
        <div id="home-legend-grid" class="legend-grid"></div>
      </section>

      <p class="footer-credit">依據《第三層.docx（極致少 5 版）》製作 · 全數公式經 3×3 方塊引擎模擬驗證</p>
    `;

    const mount3DEl = document.getElementById('home-3d-mount');
    if (mount3DEl && Cube3D) {
      home3DController = Cube3D.mountInteractiveShowcase(mount3DEl);
    }

    renderLegendItems(document.getElementById('home-legend-grid'));
    mainEl.querySelectorAll('[data-open-stage]').forEach((btn) => {
      btn.addEventListener('click', () => navigateToStage(btn.dataset.openStage));
    });
  }

  function renderStageView() {
    cleanupHome3D();
    const stage = getStageById(state.stageId);
    if (!stage) return navigateToHome();

    topbarTitleEl.textContent = `${stage.shortTitle}：${stage.title}`;
    mainEl.classList.remove('has-bottom-bar');

    const allInStage = getScenariosByStage(stage.id);
    const mainScenarios = allInStage.filter((s) => !s.isSupplement);
    const suppScenarios = allInStage.filter((s) => s.isSupplement);

    const tabsHTML = STAGES.map((st) => `
      <button class="stage-tab ${st.id === stage.id ? 'active' : ''}" type="button" data-open-stage="${st.id}">
        ${st.shortTitle}·${st.title.replace(/（.*）/, '')}
      </button>
    `).join('');

    const isShortcut = stage.id === 'shortcut';

    function renderScenarioCard(sc) {
      const startCube = createInitialCube(sc);
      const sideHTML = isShortcut
        ? renderSideViewsHTML(startCube, { title: '側面連色對照（亮色為頂排，橘框為 2 格連色）' })
        : '';
      return `<button class="scenario-card" type="button" data-open-scenario="${sc.id}">
        <div class="scenario-card-title">${sc.name}</div>
        <div class="cube-diagram-wrap">
          ${renderTopDownSVG(startCube, { size: isShortcut ? 156 : 124, viewMode: stage.viewMode })}
          <span class="front-label compact">▲ 正面朝自己</span>
        </div>
        ${sideHTML}
        <div class="scenario-card-cue">${sc.shortCue}</div>
        <div class="scenario-card-meta">
          <span class="step-count-pill">${sc.moveCount} 步</span>
        </div>
      </button>`;
    }

    const shortcutBtn = stage.shortcutPrompt
      ? `<button class="shortcut-callout" type="button" data-open-stage="shortcut">
          <span>⚡ 黃色頂面已經全黃？先打開「一步完成捷徑（Ja / Jb）」比對！</span>
          <span>→</span>
        </button>`
      : '';

    const suppHTML = suppScenarios.length > 0
      ? `<details class="supplement-details" id="supp-accordion" ${state.supplementOpen ? 'open' : ''}>
          <summary class="supplement-summary">
            <span>補充教學：想先把「同色雙眼」中間補滿（3 種位置）</span>
            <svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>
          </summary>
          <div class="supplement-content">
            <p class="supplement-intro">就算中間還沒補滿，也可直接點上方「1. 已有一面同色雙眼」換角；若你習慣先補滿一整面再換角，請依目標邊塊位置挑選：</p>
            <div class="scenario-grid">
              ${suppScenarios.map(renderScenarioCard).join('')}
            </div>
          </div>
        </details>`
      : '';

    mainEl.innerHTML = `
      <nav class="stage-tabs" aria-label="切換階段">${tabsHTML}</nav>
      <section class="stage-banner">
        <div class="stage-banner-head">
          <h1>${stage.shortTitle}：${stage.title}</h1>
          <span class="step-count-pill">${stage.countLabel}</span>
        </div>
        <p>${stage.subtitle}。點選與手上實體方塊最相符的圖案：</p>
        ${shortcutBtn}
      </section>

      <div class="scenario-grid ${isShortcut ? 'single-col' : ''}">
        ${mainScenarios.map(renderScenarioCard).join('')}
      </div>

      ${suppHTML}
    `;

    mainEl.querySelectorAll('[data-open-stage]').forEach((btn) => {
      btn.addEventListener('click', () => navigateToStage(btn.dataset.openStage));
    });
    mainEl.querySelectorAll('[data-open-scenario]').forEach((btn) => {
      btn.addEventListener('click', () => navigateToScenario(btn.dataset.openScenario));
    });
    const acc = document.getElementById('supp-accordion');
    if (acc) {
      acc.addEventListener('toggle', () => { state.supplementOpen = acc.open; });
    }
  }

  function renderFormulaChipsHTML(scenario, currentStepIdx) {
    // Group consecutive 180-degree pairs cleanly in a dashed wrapper while each 90° move remains its own tappable chip!
    const tl = scenario.timeline;
    let html = '';
    let i = 0;
    while (i < tl.length) {
      const step = tl[i];
      const stepPos = i + 1; // 1-indexed matching state.stepIdx
      const renderChip = (s, pos) => {
        const isCurrent = currentStepIdx === pos;
        const isDone = currentStepIdx > pos;
        if (s.type === 'reorient') {
          const label = s.rot === 'y2' ? '轉180°' : (s.rot === "y'" ? '逆轉90°' : '順轉90°');
          return `<button type="button" class="move-chip is-reorient-chip ${isCurrent ? 'is-current' : ''} ${isDone ? 'is-done' : ''}" data-jump-step="${pos}">${label}</button>`;
        }
        return `<button type="button" class="move-chip ${s.move === '5' ? 'is-five-chip' : ''} ${isCurrent ? 'is-current' : ''} ${isDone ? 'is-done' : ''}" data-jump-step="${pos}" title="第 ${pos} 步：${s.move} (${s.meta.letter})">${s.move}</button>`;
      };

      if (step.type === 'move' && step.pairInfo && step.pairInfo.part === 1 && i + 1 < tl.length) {
        html += `<span class="pair-group">${renderChip(tl[i], stepPos)}${renderChip(tl[i + 1], stepPos + 1)}</span>`;
        i += 2;
      } else {
        html += renderChip(step, stepPos);
        i += 1;
      }
    }
    return html;
  }

  function renderPlayerView() {
    cleanupHome3D();
    const sc = getScenarioById(state.scenarioId);
    if (!sc) return navigateToHome();
    const stage = getStageById(sc.stageId);
    const totalSteps = sc.timeline.length;
    const idx = state.stepIdx; // 0 = 怎麼拿, 1..totalSteps = timeline[idx-1], totalSteps+1 = 轉完看哪裡

    topbarTitleEl.textContent = sc.name;
    mainEl.classList.add('has-bottom-bar');

    const isHold = idx === 0;
    const isDone = idx === totalSteps + 1;
    const activeStep = (!isHold && !isDone) ? sc.timeline[idx - 1] : null;

    // Cube snapshot to show:
    // - At Hold (0): snaps[0]
    // - At Move/Reorient step k (1..totalSteps): snaps[k-1] (state BEFORE doing step k, with bold arrow for step k!)
    // - At Done (totalSteps+1): snaps[totalSteps] (final state after all steps!)
    const cubeToShow = isDone ? state.snapshots[totalSteps] : state.snapshots[Math.max(0, idx - 1)];
    const pct = isHold ? 0 : (isDone ? 100 : Math.round(((idx - 1) / totalSteps) * 100));

    // Phase indicator classes
    const p1Cls = isHold ? 'active' : 'done';
    const p2Cls = (!isHold && !isDone) ? 'active' : (isDone ? 'done' : '');
    const p3Cls = isDone ? 'active' : '';

    // Side views (show on PLL / Shortcut stages at Hold, Reorient, and Done!)
    const shouldShowSideViews = stage.showSideViews && (isHold || isDone || (activeStep && activeStep.type === 'reorient'));
    const sideViewsHTML = shouldShowSideViews
      ? renderSideViewsHTML(cubeToShow, {
          title: isDone ? '完成後四面確認' : '四面側面展開圖（比對實體方塊的連色位置）'
        })
      : '';

    // Instruction card body
    let instructionHTML = '';
    if (isHold) {
      instructionHTML = `
        <section class="instruction-card">
          <h2 class="instruction-title">步驟 1：怎麼拿（先確認正面）</h2>
          <p style="margin:0 0 8px;font-size:14px;font-weight:700;color:#1D4ED8;">${sc.holdTitle}</p>
          <ul class="bullet-list">
            ${sc.holdBullets.map((b) => `<li>${b}</li>`).join('')}
          </ul>
          <div class="tip-box">
            <strong>本次完整解法：</strong>共 <strong>${sc.moveCount}</strong> 個 90° 動作。確認手上圖案跟上方一致後，按下方「下一步」開始跟著轉！
          </div>
        </section>
      `;
    } else if (isDone) {
      const nextStageBtn = stage.nextStageId
        ? `<button class="btn btn-primary is-good" type="button" id="btn-go-next-stage">${stage.nextStageLabel} →</button>`
        : `<button class="btn btn-primary is-good" type="button" id="btn-go-home-done">🎉 完成！回到首頁</button>`;

      const extraShortcutBtn = stage.id === 'stage2'
        ? `<button class="btn btn-outline" type="button" id="btn-go-shortcut">⚡ 先看「一步完成捷徑（Ja / Jb）」</button>`
        : '';

      const extraStage3Btn = sc.isSupplement
        ? `<button class="btn btn-primary is-good" type="button" id="btn-go-s3-main">補滿完成！前往「1. 已有一面同色雙眼」→</button>`
        : '';

      instructionHTML = `
        <section class="instruction-card is-done">
          <h2 class="instruction-title">步驟 3：轉完看哪裡</h2>
          <p style="margin:0 0 8px;font-size:15px;font-weight:800;color:#059669;">${sc.doneTitle}</p>
          <ul class="bullet-list">
            ${sc.doneChecks.map((b) => `<li>${b}</li>`).join('')}
          </ul>
          ${sc.tip ? `<div class="tip-box"><strong>💡 小提醒：</strong>${sc.tip}</div>` : ''}
          <div class="done-next-actions">
            ${sc.isSupplement ? extraStage3Btn : nextStageBtn}
            ${extraShortcutBtn}
          </div>
        </section>
      `;
    } else if (activeStep.type === 'reorient') {
      instructionHTML = `
        <section class="instruction-card is-reorient">
          <span class="reorient-badge">🔄 換正面 / 重新比對提醒</span>
          <h2 class="instruction-title">${activeStep.title}</h2>
          <p style="margin:0 0 6px;font-size:13.5px;color:#78350F;font-weight:600;">${activeStep.desc}</p>
          <p style="margin:0;font-size:13.5px;color:#451A03;">${activeStep.hint}</p>
        </section>
      `;
    } else {
      const m = activeStep.meta;
      const moveOrdinal = sc.timeline.slice(0, idx).filter((s) => s.type === 'move').length;
      instructionHTML = `
        <section class="instruction-card ${m.isFive ? 'is-five' : 'is-move'}">
          <div class="move-hero">
            <div class="move-digit-box ${m.isFive ? 'is-five' : ''}">
              <span class="move-digit-num">${m.num}</span>
              <span class="move-digit-letter">${m.letter}</span>
            </div>
            <div class="move-details">
              <div class="move-seg-label">${activeStep.segmentLabel} · 第 ${moveOrdinal} / ${sc.moveCount} 動</div>
              <div class="move-desc-main">${m.desc}</div>
              <div class="move-desc-sub">${m.name}（${m.letter}）· 單次 90° 轉動</div>
              ${activeStep.pairInfo ? `<span class="pair-tag">180° 連續轉：${activeStep.pairInfo.label}</span>` : ''}
            </div>
          </div>
          ${m.isFive ? `<div class="five-hint-inline">💡 這個動作是 <strong>5（上面往右轉）</strong>：若左手食指較慢，可用右手食指從右前上角往右「回勾」代替！</div>` : ''}
        </section>
      `;
    }

    // Progress text
    let progressLabel = '準備開始（確認拿法）';
    if (isDone) progressLabel = `已完成全部 ${sc.moveCount} 步`;
    else if (activeStep && activeStep.type === 'reorient') progressLabel = `第 ${idx} / ${totalSteps} 節點 · 調整正面`;
    else if (activeStep) progressLabel = `第 ${idx} / ${totalSteps} 步 · 請跟著箭頭轉 90°`;

    const nextBtnLabel = isHold
      ? '開始跟著轉 →'
      : (idx === totalSteps ? '轉完了，看結果 ✓' : (activeStep && activeStep.type === 'reorient' ? '已轉好正面，下一步 →' : '下一步 →'));

    mainEl.innerHTML = `
      <section class="player-header-card">
        <div class="player-header-top">
          <div>
            <div class="player-stage-crumb">${stage.shortTitle} · ${stage.title}</div>
            <h1 class="player-case-title">${sc.name}</h1>
          </div>
          <span class="step-count-pill">共 ${sc.moveCount} 步</span>
        </div>
        <div class="phase-stepper" aria-label="教學進度">
          <div class="phase-pill ${p1Cls}">1. 怎麼拿</div>
          <div class="phase-pill ${p2Cls}">2. 怎麼轉</div>
          <div class="phase-pill ${p3Cls}">3. 轉完看哪裡</div>
        </div>
      </section>

      <section class="visual-card">
        <div class="progress-bar-wrap">
          <div class="progress-meta">
            <span>${progressLabel}</span>
            <span>${pct}%</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
        <div class="player-visual-dual">
          ${Cube3D ? Cube3D.renderFixedTeachingCubeHTML(cubeToShow, { viewMode: stage.viewMode, activeStep }) : ''}
          <div class="cube-diagram-wrap">
            ${renderTopDownSVG(cubeToShow, { size: 154, viewMode: stage.viewMode, activeStep })}
            <span class="front-label compact">▲ 正面朝自己</span>
          </div>
        </div>
        ${sideViewsHTML}
      </section>

      ${instructionHTML}

      <section class="formula-card">
        <div class="formula-card-head">
          <span class="formula-card-title">完整數字步驟（點任意數字可跳轉）</span>
          <span class="step-count-pill">${sc.moveCount} 步</span>
        </div>
        <div class="formula-chips">${renderFormulaChipsHTML(sc, idx)}</div>
        <p class="mnemonic-text"><strong>口訣：</strong>${sc.mnemonic}</p>
      </section>

      <div class="bottom-bar" role="region" aria-label="步驟操作列">
        <div class="controls-primary-row">
          <button id="btn-prev" class="btn btn-outline" type="button" ${idx === 0 ? 'disabled' : ''}>← 上一步</button>
          <button id="btn-next" class="btn btn-primary ${isDone ? 'is-good' : ''}" type="button" ${isDone ? 'disabled' : ''}>${isDone ? '已完成 ✓' : nextBtnLabel}</button>
        </div>
        <div class="controls-secondary-row">
          <button id="btn-replay" class="btn btn-subtle" type="button">↺ 重播</button>
          <button id="btn-repick" class="btn btn-subtle" type="button">☰ 重新選情境</button>
        </div>
      </div>
    `;

    // Wire player controls
    document.getElementById('btn-prev').addEventListener('click', () => {
      if (state.stepIdx > 0) {
        state.stepIdx--;
        renderPlayerView();
      }
    });
    document.getElementById('btn-next').addEventListener('click', () => {
      if (state.stepIdx <= totalSteps) {
        state.stepIdx++;
        renderPlayerView();
      }
    });
    document.getElementById('btn-replay').addEventListener('click', () => {
      state.stepIdx = 0;
      renderPlayerView();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    document.getElementById('btn-repick').addEventListener('click', () => {
      navigateToStage(sc.stageId);
    });

    mainEl.querySelectorAll('[data-jump-step]').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.stepIdx = Number(chip.dataset.jumpStep);
        renderPlayerView();
      });
    });

    const nextStageBtnEl = document.getElementById('btn-go-next-stage');
    if (nextStageBtnEl) {
      nextStageBtnEl.addEventListener('click', () => navigateToStage(stage.nextStageId));
    }
    const homeDoneEl = document.getElementById('btn-go-home-done');
    if (homeDoneEl) {
      homeDoneEl.addEventListener('click', () => navigateToHome());
    }
    const goShortcutEl = document.getElementById('btn-go-shortcut');
    if (goShortcutEl) {
      goShortcutEl.addEventListener('click', () => navigateToStage('shortcut'));
    }
    const goS3MainEl = document.getElementById('btn-go-s3-main');
    if (goS3MainEl) {
      goS3MainEl.addEventListener('click', () => navigateToScenario('s3-one-hl'));
    }
  }

  // ==================== NAVIGATION & HASH ROUTING ====================

  function syncHash() {
    let target = '#home';
    if (state.view === 'stage' && state.stageId) target = `#stage/${state.stageId}`;
    else if (state.view === 'player' && state.scenarioId) target = `#case/${state.scenarioId}`;
    if (window.location.hash !== target) {
      history.pushState(null, '', target);
    }
  }

  function navigateToHome(skipHash) {
    state.view = 'home';
    state.stageId = null;
    state.scenarioId = null;
    state.stepIdx = 0;
    if (!skipHash) syncHash();
    renderHome();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function navigateToStage(stageId, skipHash) {
    const st = getStageById(stageId);
    if (!st) return navigateToHome(skipHash);
    state.view = 'stage';
    state.stageId = stageId;
    state.scenarioId = null;
    state.stepIdx = 0;
    if (!skipHash) syncHash();
    renderStageView();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function navigateToScenario(scenarioId, skipHash) {
    const sc = getScenarioById(scenarioId);
    if (!sc) return navigateToHome(skipHash);
    state.view = 'player';
    state.stageId = sc.stageId;
    state.scenarioId = sc.id;
    state.stepIdx = 0;
    state.snapshots = computeSnapshots(sc);
    if (!skipHash) syncHash();
    renderPlayerView();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function applyHashRoute() {
    const hash = window.location.hash || '#home';
    if (hash.startsWith('#stage/')) {
      navigateToStage(hash.slice(7), true);
    } else if (hash.startsWith('#case/')) {
      navigateToScenario(hash.slice(6), true);
    } else {
      navigateToHome(true);
    }
  }

  // Keyboard shortcuts for desktop convenience (Left/Right arrow in player)
  document.addEventListener('keydown', (e) => {
    if (!legendModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeLegend();
      return;
    }
    if (state.view !== 'player') return;
    const sc = getScenarioById(state.scenarioId);
    if (!sc) return;
    if (e.key === 'ArrowRight' && state.stepIdx <= sc.timeline.length) {
      state.stepIdx++;
      renderPlayerView();
    } else if (e.key === 'ArrowLeft' && state.stepIdx > 0) {
      state.stepIdx--;
      renderPlayerView();
    }
  });

  // Global event listeners
  btnHome.addEventListener('click', () => navigateToHome());
  btnLegend.addEventListener('click', openLegend);
  btnCloseLegend.addEventListener('click', closeLegend);
  legendModal.addEventListener('click', (e) => {
    if (e.target === legendModal) closeLegend();
  });
  window.addEventListener('popstate', applyHashRoute);

  // Initialize
  renderLegendItems(legendGrid);
  applyHashRoute();
})();
