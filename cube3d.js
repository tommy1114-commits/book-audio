/**
 * Self-contained 3D 3x3 Rubik's Cube Component (Pure CSS 3D + Pointer Events)
 * Zero external dependencies — works offline & directly on GitHub Pages.
 *
 * Supports:
 * 1. Interactive Home Showcase mode: 3/4 view, smooth whole-cube auto-rotation,
 *    mouse & touch finger dragging, Play/Pause toggle, prefers-reduced-motion support.
 * 2. Fixed Teaching mode: fixed 3/4 viewing angle showing Top + Front + Right faces
 *    rendered live from CubeEngine's 54-sticker state, with clear Front indicator
 *    and highlighted active layer + direction arrows for every 1-8 move!
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Cube3D = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const HEX = {
    Y: '#FACC15',
    W: '#FFFFFF',
    G: '#16A34A',
    B: '#2563EB',
    O: '#F97316',
    R: '#EF4444',
    MUTED: '#CBD5E1'
  };

  // Face index in CubeEngine: 0=U, 1=D, 2=F, 3=B, 4=L, 5=R
  const FACES = [
    { key: 'front', idx: 2, label: '正面' },
    { key: 'back',  idx: 3, label: '背面' },
    { key: 'right', idx: 5, label: '右面' },
    { key: 'left',  idx: 4, label: '左面' },
    { key: 'top',   idx: 0, label: '頂面' },
    { key: 'bottom',idx: 1, label: '白底' }
  ];

  // Which stickers (by face key & cell index 0..8) belong to each move's turning layer
  function isStickerInLayer(faceKey, cellIdx, moveDigit) {
    const r = Math.floor(cellIdx / 3);
    const c = cellIdx % 3;
    switch (moveDigit) {
      case '4': // R
      case '1': // R'
        if (faceKey === 'right') return true;
        if (faceKey === 'top' || faceKey === 'front' || faceKey === 'bottom') return c === 2;
        if (faceKey === 'back') return c === 0;
        return false;
      case '7': // L
      case '8': // L'
        if (faceKey === 'left') return true;
        if (faceKey === 'top' || faceKey === 'front' || faceKey === 'bottom') return c === 0;
        if (faceKey === 'back') return c === 2;
        return false;
      case '2': // U
      case '5': // U'
        if (faceKey === 'top') return true;
        if (faceKey === 'front' || faceKey === 'right' || faceKey === 'back' || faceKey === 'left') return r === 0;
        return false;
      case '6': // F
      case '3': // F'
        if (faceKey === 'front') return true;
        if (faceKey === 'top') return r === 2;
        if (faceKey === 'right') return c === 0;
        if (faceKey === 'left') return c === 2;
        if (faceKey === 'bottom') return r === 0;
        return false;
      default:
        return false;
    }
  }

  // Directional glyph placed on highlighted stickers for unmistakable 3D guidance
  function getFaceArrow(faceKey, moveDigit) {
    // Returns { svgPath or text, pos: {top,left} } for visible faces (top, front, right)
    if (moveDigit === '4') { // R: right up
      if (faceKey === 'front') return { col: 2, arrow: '↑' };
      if (faceKey === 'top')   return { col: 2, arrow: '↑' };
      if (faceKey === 'right') return { center: true, arrow: '↻' };
    }
    if (moveDigit === '1') { // R': right down
      if (faceKey === 'front') return { col: 2, arrow: '↓' };
      if (faceKey === 'top')   return { col: 2, arrow: '↓' };
      if (faceKey === 'right') return { center: true, arrow: '↺' };
    }
    if (moveDigit === '8') { // L': left up
      if (faceKey === 'front') return { col: 0, arrow: '↑' };
      if (faceKey === 'top')   return { col: 0, arrow: '↑' };
    }
    if (moveDigit === '7') { // L: left down
      if (faceKey === 'front') return { col: 0, arrow: '↓' };
      if (faceKey === 'top')   return { col: 0, arrow: '↓' };
    }
    if (moveDigit === '2') { // U: top CW (front row goes left)
      if (faceKey === 'front') return { row: 0, arrow: '←' };
      if (faceKey === 'right') return { row: 0, arrow: '←' };
      if (faceKey === 'top')   return { center: true, arrow: '↻' };
    }
    if (moveDigit === '5') { // U': top CCW (front row goes right)
      if (faceKey === 'front') return { row: 0, arrow: '→' };
      if (faceKey === 'right') return { row: 0, arrow: '→' };
      if (faceKey === 'top')   return { center: true, arrow: '↺' };
    }
    if (moveDigit === '6') { // F: front CW
      if (faceKey === 'front') return { center: true, arrow: '↻' };
      if (faceKey === 'top')   return { row: 2, arrow: '→' };
      if (faceKey === 'right') return { col: 0, arrow: '↓' };
    }
    if (moveDigit === '3') { // F': front CCW
      if (faceKey === 'front') return { center: true, arrow: '↺' };
      if (faceKey === 'top')   return { row: 2, arrow: '←' };
      if (faceKey === 'right') return { col: 0, arrow: '↑' };
    }
    return null;
  }

  function buildCubeHTML(cube, opts) {
    const viewMode = (opts && opts.viewMode) || 'full'; // 'full' | 'cross' | 'oll' | 'pll'
    const activeMove = (opts && opts.activeMove) || null; // '1'..'8' or null
    const showFrontTag = !!(opts && opts.showFrontTag);
    const isFive = activeMove === '5';

    const facesHTML = FACES.map((face) => {
      const stickers = cube.f[face.idx];
      const arrowSpec = activeMove ? getFaceArrow(face.key, activeMove) : null;

      let cellsHTML = '';
      for (let i = 0; i < 9; i++) {
        const col = stickers[i];
        let hex = HEX[col] || HEX.MUTED;

        // In OLL / Cross teaching mode, keep F2L (bottom two rows on sides, bottom face) vivid
        // and mute non-yellow top-layer stickers so yellow pattern pops clearly!
        const r = Math.floor(i / 3);
        const c = i % 3;
        if (viewMode === 'oll') {
          if (face.key === 'top' && col !== 'Y') hex = '#E2E8F0';
          if ((face.key === 'front' || face.key === 'right' || face.key === 'back' || face.key === 'left') && r === 0 && col !== 'Y') {
            hex = '#CBD5E1';
          }
        } else if (viewMode === 'cross') {
          if (face.key === 'top') {
            const isEdgeOrCenter = (r === 1 || c === 1);
            hex = (isEdgeOrCenter && col === 'Y') ? HEX.Y : '#E2E8F0';
          } else if ((face.key === 'front' || face.key === 'right' || face.key === 'back' || face.key === 'left') && r === 0) {
            hex = (c === 1 && col === 'Y') ? HEX.Y : '#CBD5E1';
          }
        }

        const inLayer = activeMove ? isStickerInLayer(face.key, i, activeMove) : false;
        const hlCls = inLayer ? (isFive ? ' is-hl-five' : ' is-hl') : '';

        // Check if this cell should render a crisp directional arrow
        let arrowHTML = '';
        if (arrowSpec) {
          const hit =
            (arrowSpec.center && i === 4) ||
            (arrowSpec.col !== undefined && c === arrowSpec.col && r === 1) ||
            (arrowSpec.row !== undefined && r === arrowSpec.row && c === 1);
          if (hit) {
            arrowHTML = `<span class="c3d-arrow ${isFive ? 'is-five' : ''}">${arrowSpec.arrow}</span>`;
          }
        }

        cellsHTML += `<div class="c3d-cell${hlCls}" style="background:${hex}">${arrowHTML}</div>`;
      }

      const frontBadge = (showFrontTag && face.key === 'front')
        ? '<span class="c3d-front-chip">正面</span>'
        : '';

      return `<div class="c3d-face c3d-${face.key}">${cellsHTML}${frontBadge}</div>`;
    }).join('');

    return `<div class="c3d-cube">${facesHTML}</div>`;
  }

  /**
   * Mount interactive 3D showcase cube on the Home screen.
   * Returns a controller with { destroy(), setPlaying(bool), resetView(), getAngles() }.
   */
  function mountInteractiveShowcase(containerEl, opts) {
    const Engine = (typeof window !== 'undefined' && window.CubeEngine)
      ? window.CubeEngine
      : require('./cube-engine.js');
    const cube = new Engine.Cube();
    // Keep all 6 faces solved so every face clearly shows its 3x3 color grid
    const reducedMotionQuery = typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    const prefersReduced = !!(reducedMotionQuery && reducedMotionQuery.matches);

    // Classic 3/4 view showing Top (Yellow), Front (Green), and Right (Red) clearly
    const DEFAULT_RX = -26;
    const DEFAULT_RY = -36;
    let rotX = DEFAULT_RX;
    let rotY = DEFAULT_RY;
    let isPlaying = !prefersReduced;
    let isDragging = false;
    let lastX = 0;
    let lastY = 0;
    let rafId = null;
    let lastTs = 0;
    let destroyed = false;

    const sceneClass = (opts && opts.sceneClass) || 'c3d-scene-home';
    containerEl.innerHTML = `
      <div class="c3d-showcase-wrap">
        <div class="c3d-stage ${sceneClass}" id="home-3d-stage" role="img" aria-label="可拖曳旋轉的立體 3×3 魔術方塊">
          ${buildCubeHTML(cube, { viewMode: 'full', showFrontTag: false })}
        </div>
        <div class="c3d-controls">
          <button type="button" class="c3d-ctrl-btn" id="btn-3d-toggle" aria-pressed="${!isPlaying}">
            ${isPlaying ? '⏸ 暫停旋轉' : '▶ 播放旋轉'}
          </button>
          <button type="button" class="c3d-ctrl-btn is-secondary" id="btn-3d-reset" title="回到預設三分之四視角">
            ↺ 重設視角
          </button>
        </div>
        <div class="c3d-hint" id="home-3d-hint">
          ${prefersReduced
            ? '已依裝置「減少動態效果」預設暫停 · 可直接拖曳方塊查看各面'
            : '用手指或滑鼠拖曳可自由轉動視角'}
        </div>
      </div>
    `;

    const stageEl = containerEl.querySelector('#home-3d-stage');
    const cubeEl = stageEl.querySelector('.c3d-cube');
    const btnToggle = containerEl.querySelector('#btn-3d-toggle');
    const btnReset = containerEl.querySelector('#btn-3d-reset');
    const hintEl = containerEl.querySelector('#home-3d-hint');

    function applyTransform() {
      if (!cubeEl) return;
      cubeEl.style.transform = `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
      stageEl.dataset.rotX = rotX.toFixed(1);
      stageEl.dataset.rotY = rotY.toFixed(1);
      stageEl.dataset.playing = String(isPlaying);
    }

    function updateToggleUI() {
      btnToggle.textContent = isPlaying ? '⏸ 暫停旋轉' : '▶ 播放旋轉';
      btnToggle.setAttribute('aria-pressed', String(!isPlaying));
      if (!isPlaying && prefersReduced) {
        hintEl.textContent = '已依裝置「減少動態效果」預設暫停 · 可直接拖曳方塊查看各面';
      } else if (!isPlaying) {
        hintEl.textContent = '已暫停轉動 · 仍可用手指或滑鼠拖曳改變視角';
      } else {
        hintEl.textContent = '用手指或滑鼠拖曳可自由轉動視角';
      }
    }

    function tick(ts) {
      if (destroyed) return;
      if (lastTs === 0) lastTs = ts;
      const dt = Math.min((ts - lastTs) / 1000, 0.1);
      lastTs = ts;
      if (isPlaying && !isDragging) {
        rotY = (rotY + dt * 22) % 360;
        applyTransform();
      }
      rafId = window.requestAnimationFrame(tick);
    }

    // Pointer Events for unified Mouse + Touch finger dragging
    function onPointerDown(e) {
      isDragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      stageEl.classList.add('is-dragging');
      if (stageEl.setPointerCapture) {
        try { stageEl.setPointerCapture(e.pointerId); } catch (_) {}
      }
    }

    function onPointerMove(e) {
      if (!isDragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      rotY += dx * 0.7;
      rotX = Math.max(-85, Math.min(85, rotX - dy * 0.7));
      applyTransform();
    }

    function onPointerUp(e) {
      if (!isDragging) return;
      isDragging = false;
      stageEl.classList.remove('is-dragging');
      lastTs = 0;
      if (stageEl.releasePointerCapture) {
        try { stageEl.releasePointerCapture(e.pointerId); } catch (_) {}
      }
    }

    stageEl.addEventListener('pointerdown', onPointerDown);
    stageEl.addEventListener('pointermove', onPointerMove);
    stageEl.addEventListener('pointerup', onPointerUp);
    stageEl.addEventListener('pointercancel', onPointerUp);

    btnToggle.addEventListener('click', () => {
      isPlaying = !isPlaying;
      lastTs = 0;
      updateToggleUI();
      applyTransform();
    });

    btnReset.addEventListener('click', () => {
      rotX = DEFAULT_RX;
      rotY = DEFAULT_RY;
      applyTransform();
    });

    applyTransform();
    updateToggleUI();
    rafId = window.requestAnimationFrame(tick);

    return {
      destroy() {
        destroyed = true;
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      },
      setPlaying(flag) {
        isPlaying = !!flag;
        updateToggleUI();
        applyTransform();
      },
      resetView() {
        rotX = DEFAULT_RX;
        rotY = DEFAULT_RY;
        applyTransform();
      },
      getAngles() {
        return { rotX, rotY, isPlaying };
      }
    };
  }

  /**
   * Render a FIXED-ANGLE 3D cube HTML string for the teaching/player view.
   * Always faces Front + Top + Right steadily so the user can directly compare with their physical cube.
   */
  function renderFixedTeachingCubeHTML(cube, opts) {
    const viewMode = (opts && opts.viewMode) || 'oll';
    const activeStep = (opts && opts.activeStep) || null;
    const activeMove = (activeStep && activeStep.type === 'move') ? activeStep.move : null;
    const isReorient = !!(activeStep && activeStep.type === 'reorient');

    // Fixed comfortable 3/4 teaching angle: Top clearly visible, Front clearly visible on lower-left, Right on lower-right
    const fixedTransform = 'rotateX(-30deg) rotateY(-28deg)';
    const reorientRing = isReorient
      ? `<div class="c3d-reorient-tag">${activeStep.rot === 'y2' ? '↻ 整顆轉 180°' : (activeStep.rot === "y'" ? '↺ 整顆逆轉 90°' : '↻ 整顆順轉 90°')}</div>`
      : '';

    const html = buildCubeHTML(cube, {
      viewMode,
      activeMove,
      showFrontTag: true
    }).replace('<div class="c3d-cube">', `<div class="c3d-cube" style="transform:${fixedTransform}">`);

    return `<div class="c3d-fixed-wrap">
      <div class="c3d-stage c3d-scene-teach" role="img" aria-label="固定視角立體 3×3 魔術方塊（指示正面與旋轉層）">
        ${html}
        ${reorientRing}
      </div>
      <span class="c3d-fixed-caption">立體固定視角（黃頂／正面）</span>
    </div>`;
  }

  return {
    mountInteractiveShowcase,
    renderFixedTeachingCubeHTML
  };
});
