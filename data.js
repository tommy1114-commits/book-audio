/**
 * Verified Layer 3 Scenario Data (based on 第三層.docx 極致少 5 版)
 * Every scenario is verified by cube-engine.js from a physically reachable 54-sticker state.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./cube-engine.js'));
  } else {
    root.CubeData = factory(root.CubeEngine);
  }
})(typeof self !== 'undefined' ? self : this, function (Engine) {
  'use strict';

  const { Cube, invertSeq, expandMoves, countFives } = Engine;

  const STAGES = [
    {
      id: 'stage1',
      shortTitle: '階段一',
      title: '黃色十字',
      subtitle: '先把黃色頂面拼出十字（3 種情境）',
      countLabel: '3 種情境',
      viewMode: 'cross',
      nextStageId: 'stage2',
      nextStageLabel: '前往階段二：黃色頂面全黃'
    },
    {
      id: 'stage2',
      shortTitle: '階段二',
      title: '黃色頂面全黃',
      subtitle: '十字後的全部 7 種頂面情境',
      countLabel: '7 種情境',
      viewMode: 'oll',
      nextStageId: 'stage3',
      nextStageLabel: '前往階段三：角塊歸位',
      shortcutPrompt: true
    },
    {
      id: 'shortcut',
      shortTitle: '一步捷徑',
      title: '一步完成捷徑（Ja / Jb）',
      subtitle: '黃色頂面全黃後，一面完整＋三面 2+1 連色直接收尾',
      countLabel: '2 種捷徑',
      viewMode: 'pll',
      showSideViews: true,
      nextStageId: null,
      nextStageLabel: '回首頁'
    },
    {
      id: 'stage3',
      shortTitle: '階段三',
      title: '角塊歸位',
      subtitle: '讓四個側面都出現「同色雙眼」（含補滿雙眼補充）',
      countLabel: '2 種＋補充',
      viewMode: 'pll',
      showSideViews: true,
      nextStageId: 'stage4',
      nextStageLabel: '前往階段四：邊塊歸位'
    },
    {
      id: 'stage4',
      shortTitle: '階段四',
      title: '邊塊歸位',
      subtitle: '最後一步完成六面！全部只靠同一組萬用公式',
      countLabel: '4 種情境',
      viewMode: 'pll',
      showSideViews: true,
      nextStageId: null,
      nextStageLabel: '🎉 完成！回到首頁'
    }
  ];

  // Helper to build a scenario with verified timeline steps
  function buildScenario(cfg) {
    const timeline = [];
    const formulaGroups = [];
    cfg.segments.forEach((seg, idx) => {
      if (seg.type === 'reorient') {
        timeline.push({
          type: 'reorient',
          rot: seg.rot,
          title: seg.title,
          desc: seg.desc,
          hint: seg.hint,
          segmentIndex: idx
        });
        formulaGroups.push({ type: 'reorient', label: seg.chipLabel || '換正面' });
      } else {
        const expanded = expandMoves(seg.moves, idx, seg.label || `第 ${idx + 1} 段`);
        expanded.forEach((s) => timeline.push(s));
        formulaGroups.push({
          type: 'moves',
          label: seg.label,
          moves: seg.moves,
          std: seg.std || ''
        });
      }
    });

    const fiveCount = countFives(timeline);
    const moveCount = timeline.filter((s) => s.type === 'move').length;

    return Object.assign({}, cfg, {
      timeline,
      formulaGroups,
      fiveCount,
      moveCount
    });
  }

  // Helper to create initial Cube state for a scenario
  function createInitialCube(scenario) {
    if (typeof scenario.buildStartCube === 'function') {
      return scenario.buildStartCube();
    }
    const c = new Cube();
    if (scenario.setupInverseOf) {
      c.apply(invertSeq(scenario.setupInverseOf));
    } else if (scenario.setupMoves) {
      c.apply(scenario.setupMoves);
    }
    return c;
  }

  const SCENARIOS = [
    // ==================== STAGE 1: 黃色十字 ====================
    buildScenario({
      id: 's1-line',
      stageId: 'stage1',
      name: '1. 一字形（橫線）',
      shortCue: '中間橫排 3 格黃色',
      holdTitle: '把三個相連的黃色擺成「水平橫線」',
      holdBullets: [
        '頂面「左中、中心、右中」三個為黃色（橫著放，不要直著放）。',
        '前、後兩個邊塊的黃色位在側邊，此時正面朝向自己。'
      ],
      segments: [
        { type: 'moves', label: '一字形公式', moves: '6 4 2 1 5 3', std: "F R U R' U' F'" }
      ],
      mnemonic: '前順 → 右上 → 上左 → 右下 → 上右 → 前逆',
      doneTitle: '頂面已出現完整的「黃色十字」！',
      doneChecks: [
        '檢查頂面「上中、下中、左中、右中＋中心」5 格全部是黃色。',
        '第一、二層與白底保持完好無缺，可以直接進入階段二。'
      ],
      tip: '公式裡唯一的 5 可用右手食指從右前上角往右「回勾」，不用動左手食指。',
      setupInverseOf: '6 4 2 1 5 3',
      verifyEnd: (c) => c.isF2LSolved() && c.isYellowCrossSolved()
    }),

    buildScenario({
      id: 's1-lshape',
      stageId: 'stage1',
      name: '2. 小拐角（9 點鐘）',
      shortCue: '上方與左方 2 邊塊為黃',
      holdTitle: '把小拐角放在「左上角」（像時鐘 9 點鐘）',
      holdBullets: [
        '轉動上層或整顆方塊，讓兩個黃色邊塊位在「上方」與「左方」。',
        '此時正面與右側的邊塊黃色在側邊，正面朝向自己。'
      ],
      segments: [
        { type: 'moves', label: '小拐角一步公式', moves: '6 2 4 5 1 3', std: "F U R U' R' F'" }
      ],
      mnemonic: '前順 → 上左 → 右上 → 上右 → 右下 → 前逆',
      doneTitle: '一次直接完成「黃色十字」！',
      doneChecks: [
        '頂面 4 個黃色邊塊都已翻正，形成黃色十字。',
        '若想少背公式，也可把「一字形公式 6-4-2-1-5-3」連續做 2 次。'
      ],
      tip: '遇到第 4 步的 5 時，可用右手食指回勾順手帶過。',
      setupInverseOf: '6 2 4 5 1 3',
      verifyEnd: (c) => c.isF2LSolved() && c.isYellowCrossSolved()
    }),

    buildScenario({
      id: 's1-dot',
      stageId: 'stage1',
      name: '3. 單點（只有中心黃）',
      shortCue: '四個邊塊都還沒翻正',
      holdTitle: '任意方向拿著即可開始',
      holdBullets: [
        '頂面四個邊塊都沒有黃色朝上（只有中心格是黃色，先忽略角塊）。',
        '白底朝下、黃心朝上，任選一面當正面朝向自己即可。'
      ],
      segments: [
        { type: 'moves', label: '第 1 段（先變小拐角）', moves: '6 4 2 1 5 3', std: "F R U R' U' F'" },
        {
          type: 'reorient',
          rot: 'y2',
          chipLabel: '轉 180° 換正面',
          title: '第 1 段完成！請重新比對並調整正面',
          desc: '現在頂面已經出現「小拐角」（落在右下角 3 點與 6 點鐘位置）。',
          hint: '請將整顆方塊水平旋轉 180°（或轉上層 2 2），把小拐角擺到「左上角（9 點鐘）」，確認好正面後再按下一步！'
        },
        { type: 'moves', label: '第 2 段（完成十字）', moves: '6 2 4 5 1 3', std: "F U R U' R' F'" }
      ],
      mnemonic: '第 1 段：前順 右上 上左 右下 上右 前逆 → 轉 180° 把小拐角放左上 → 第 2 段：前順 上左 右上 上右 右下 前逆',
      doneTitle: '兩段完成「黃色十字」！',
      doneChecks: [
        '頂面四個邊塊全部翻正，形成黃色十字。',
        '第一、二層與白底保持完好，接著進入階段二！'
      ],
      tip: '實際操作時，若不想整顆轉 180°，也可以改轉上層兩下「2 2」把小拐角轉到左上角。',
      setupInverseOf: '6 4 2 1 5 3 y2 6 2 4 5 1 3',
      verifyEnd: (c) => c.isF2LSolved() && c.isYellowCrossSolved()
    }),

    // ==================== STAGE 2: 黃色頂面全黃 (全部 0 個 5) ====================
    buildScenario({
      id: 's2-headlights',
      stageId: 'stage2',
      name: '1. 雙車燈／坦克',
      shortCue: '左兩排全黃，雙側黃朝右',
      holdTitle: '把兩個側邊黃色朝「右邊」（左邊兩排 6 格全黃）',
      holdBullets: [
        '頂面左邊兩排共 6 格都是黃色，加上右中一格共 7 格黃。',
        '右邊上下兩顆角塊的黃色同時朝向「右側」（像車頭雙燈照向右邊）。'
      ],
      segments: [
        { type: 'moves', label: '第 1 段（雙魚）', moves: '3 7 6 1 3 8 6 4', std: "F' L F R' F' L' F R" },
        { type: 'moves', label: '第 2 段（右手小魚）', moves: '4 2 1 2 4 2 2 1', std: "R U R' U R U2 R'" }
      ],
      mnemonic: '前逆 左下 前順 右下 前逆 左上 前順 右上 → 直接接：右上 上左 右下 上左 右上 上左兩下 右下',
      doneTitle: '黃色頂面 9 格全黃完成！',
      doneChecks: [
        '檢查頂面 9 格是否全為黃色，且第一、二層沒有被打亂。',
        '小技巧：第 1 段結尾的 4 與第 2 段開頭的 4 連在一起，熟練後可直接合轉「4 4」。'
      ],
      tip: '若習慣把雙黃朝「左邊」，也可改用 8-2-2-7-2-8-2-7 → 4-2-2-1-5-4-5-1。',
      setupInverseOf: '3 7 6 1 3 8 6 4 4 2 1 2 4 2 2 1',
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved()
    }),

    buildScenario({
      id: 's2-sune',
      stageId: 'stage2',
      name: '2. 右手小魚',
      shortCue: '魚頭左下，正面右下側為黃',
      holdTitle: '魚頭放「左下角」，確認正面右下角側邊是黃色',
      holdBullets: [
        '頂面只有 1 個角塊朝上（加上十字共 5 格黃），把這顆角塊放「左下角」。',
        '看正面右下角的側邊貼紙：必須是黃色才屬於右手小魚。'
      ],
      segments: [
        { type: 'moves', label: '右手小魚', moves: '4 2 1 2 4 2 2 1', std: "R U R' U R U2 R'" }
      ],
      mnemonic: '右上 → 上左 → 右下 → 上左 → 右上 → 上左兩下 → 右下',
      doneTitle: '一次直接完成黃色頂面全黃！',
      doneChecks: [
        '頂面 9 格全部變黃，全程只用右手與食指推 2，非常順手！',
        '接下來可以看看有沒有符合「一步完成捷徑（Ja / Jb）」，沒有就進入階段三。'
      ],
      tip: '右手小魚是最核心的基礎公式，階段二好幾種情境都能直接沿用它！',
      setupInverseOf: '4 2 1 2 4 2 2 1',
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved()
    }),

    buildScenario({
      id: 's2-antisune',
      stageId: 'stage2',
      name: '3. 反小魚（右手兩次解）',
      shortCue: '魚頭左下，正面右下非黃',
      holdTitle: '魚頭放「左下角」，正面右下側不是黃色（黃色在右側前角）',
      holdBullets: [
        '頂面一樣只有 1 個角塊朝上，放到「左下角」。',
        '看正面右下角側邊：如果不是黃色（黃色在右面的前側），就是反小魚！'
      ],
      segments: [
        { type: 'moves', label: '第 1 段（右手小魚）', moves: '4 2 1 2 4 2 2 1', std: "R U R' U R U2 R'" },
        { type: 'moves', label: '中間轉 180°', moves: '2 2', std: 'U2' },
        { type: 'moves', label: '第 2 段（右手小魚）', moves: '4 2 1 2 4 2 2 1', std: "R U R' U R U2 R'" }
      ],
      mnemonic: '右手小魚 (4-2-1-2-4-2-2-1) → 上左轉兩下 (2 2) → 再做一次右手小魚',
      doneTitle: '完成黃色頂面全黃！',
      doneChecks: [
        '第 1 段做完會變成標準右手小魚（魚頭在右上），轉 2 2 移回左下角，再做一次即全黃！',
        '若想更短步數，也可用魚頭放右上角做 4-2-2-1-5-4-5-1（8 步）。'
      ],
      tip: '這個版本完全沿用右手小魚，不用背新公式！',
      setupInverseOf: '4 2 1 2 4 2 2 1 2 2 4 2 1 2 4 2 2 1',
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved()
    }),

    buildScenario({
      id: 's2-chameleon',
      stageId: 'stage2',
      name: '4. 領結／雙眼朝前後',
      shortCue: '右兩排全黃，左兩黃朝前與後',
      holdTitle: '右邊兩排全黃，左邊兩黃分別朝「前」與朝「後」',
      holdBullets: [
        '頂面右邊兩排共 6 格全黃，加上左中一格共 7 格黃。',
        '左邊上下兩顆角塊的黃色不是朝左，而是一顆朝前、一顆朝後（跟雙車燈不同）。'
      ],
      segments: [
        { type: 'moves', label: '8 步神公式', moves: '7 6 1 3 8 6 4 3', std: "L F R' F' L' F R F'" }
      ],
      mnemonic: '左下 → 前順 → 右下 → 前逆 → 左上 → 前順 → 右上 → 前逆',
      doneTitle: '短短 8 步直接完成黃色頂面！',
      doneChecks: [
        '完全沒有任何上層轉動，短短 8 步頂面 9 格一次全黃！'
      ],
      tip: '記住節奏：「左先下、右再下、左再上、右再上」，中間穿插「前順、前逆」交替！',
      setupInverseOf: '7 6 1 3 8 6 4 3',
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved()
    }),

    buildScenario({
      id: 's2-bowtie',
      stageId: 'stage2',
      name: '5. 雙魚／斜角兩格',
      shortCue: '右上與左下為黃，正面右下側黃',
      holdTitle: '對角兩黃放「右上＋左下」，正面右下側為黃',
      holdBullets: [
        '頂面呈現對角兩顆黃角塊，轉動方塊讓它們落在「右上角」與「左下角」。',
        '確認「正面右下側」是黃色、「左側左上側」也是黃色。'
      ],
      segments: [
        { type: 'moves', label: '8 步神公式', moves: '3 7 6 1 3 8 6 4', std: "F' L F R' F' L' F R" }
      ],
      mnemonic: '前逆 → 左下 → 前順 → 右下 → 前逆 → 左上 → 前順 → 右上',
      doneTitle: '短短 8 步完成黃色頂面全黃！',
      doneChecks: [
        '這組就是「領結公式」把結尾的 3 移到最前面！一樣只要 8 步！'
      ],
      tip: '跟領結一起記超划算：領結是「7 6 1 3 8 6 4 3」，雙魚把最後的 3 搬到頭變成「3 7 6 1 3 8 6 4」。',
      setupInverseOf: '3 7 6 1 3 8 6 4',
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved()
    }),

    buildScenario({
      id: 's2-h',
      stageId: 'stage2',
      name: '6. 十字四邊（左右對開）',
      shortCue: '頂面只有十字，左右各兩黃',
      holdTitle: '把兩對側邊黃色擺在「左邊」與「右邊」',
      holdBullets: [
        '頂面只有黃色十字（4 個角塊都不是黃色）。',
        '確認左面有 2 顆黃色、右面也有 2 顆黃色（正面與背面沒有黃色）。'
      ],
      segments: [
        { type: 'moves', label: '第 1 次右手小魚', moves: '4 2 1 2 4 2 2 1', std: "R U R' U R U2 R'" },
        { type: 'moves', label: '第 2 次右手小魚', moves: '4 2 1 2 4 2 2 1', std: "R U R' U R U2 R'" }
      ],
      mnemonic: '右手小魚 (4-2-1-2-4-2-2-1) 直接連續做 2 次（中間不轉上層）',
      doneTitle: '連做兩次小魚，頂面 9 格全黃！',
      doneChecks: [
        '第 1 次做完會變成標準右手小魚，不用調角度直接接第 2 次即全黃！'
      ],
      tip: '完全不用多背新公式，靠最熟的右手小魚連打兩次就好！',
      setupInverseOf: '4 2 1 2 4 2 2 1 4 2 1 2 4 2 2 1',
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved()
    }),

    buildScenario({
      id: 's2-pi',
      stageId: 'stage2',
      name: '7. 十字一對兩側（開汽車）',
      shortCue: '左邊一對黃，右邊一前一後',
      holdTitle: '把並排的「一對黃色」放左邊，右邊兩黃一前、一後',
      holdBullets: [
        '頂面只有黃色十字（0 個角塊朝上）。',
        '找到兩顆黃色並排在同一側的那一面，擺在「左邊」；右側兩顆黃色會分別朝前與朝後。'
      ],
      segments: [
        { type: 'moves', label: '純右手 1/2 公式', moves: '1 2 2 1 1 2 1 1 2 1 1 2 2 1', std: "R' U2 R2 U R2 U R2 U2 R'" }
      ],
      mnemonic: '右下 → 上左兩下 → 右下兩下 → 上左 → 右下兩下 → 上左 → 右下兩下 → 上左兩下 → 右下',
      doneTitle: '純右手完成黃色頂面！',
      doneChecks: [
        '只用到 1 和 2 兩個數字！右手食指一路順推 2，非常流暢。'
      ],
      tip: '口訣節奏很好抓：頭尾都是「1 - 22」，中間重複「11 - 2」三次（最後接 11 - 22 - 1）。',
      setupInverseOf: '1 2 2 1 1 2 1 1 2 1 1 2 2 1',
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved()
    }),

    // ==================== 一步完成捷徑 (Ja / Jb) ====================
    buildScenario({
      id: 'sc-jb',
      stageId: 'shortcut',
      name: '1. Jb 型（完整面朝正面）',
      shortCue: '完整面朝正面，右面靠後兩格連色',
      holdTitle: '把完整的一面（例如綠-綠-綠）朝「正面」對著自己',
      holdBullets: [
        '確認一面已完全拼好，另外三面都是「2 格連色＋1 格異色」。',
        '把完整面朝向「正面」對著自己，看側面圖：右面是「靠後兩格連色」、左面是「靠前兩格連色」（若改放左邊看，正面是右邊兩格連色）。'
      ],
      segments: [
        { type: 'moves', label: 'Jb 一步完成公式', moves: '7 5 4 2 2 8 2 7 2 2 8 1', std: "L U' R U2 L' U L U2 L' R'" },
        { type: 'moves', label: '最後對齊上層', moves: '2', std: 'U' }
      ],
      mnemonic: '左下 (上右) 右上 上左兩下 → 左上 上左 → 左下 上左兩下 → 左上 右下 → 最後轉 2 對齊',
      doneTitle: '🎉 一步直接六面完成！',
      doneChecks: [
        '所有六個面都已完全歸位！',
        '若習慣完整面放左邊，也可用 4-2-2-1-5-4-2-2-8-2-1-5-7（13 步）。'
      ],
      tip: 'Jb 與 Ja 最快區分法：把完整面放「左邊」看正面，2 格連色在「右邊」就是 Jb，在「左邊」就是 Ja！',
      setupInverseOf: '7 5 4 2 2 8 2 7 2 2 8 1 2',
      verifyEnd: (c) => c.isFullySolved()
    }),

    buildScenario({
      id: 'sc-ja',
      stageId: 'shortcut',
      name: '2. Ja 型（完整面朝左邊）',
      shortCue: '完整面朝左邊，正面靠左兩格連色',
      holdTitle: '把完整的一面（例如橘-橘-橘）朝「左邊」',
      holdBullets: [
        '確認一面已完全拼好，另外三面都是「2 格連色＋1 格異色」。',
        '把完整面放「左邊」，看正面側面圖：正面是「左邊兩格連色」（綠-綠-紅），右面是「靠前兩格連色」（藍-藍-綠）。'
      ],
      segments: [
        { type: 'moves', label: 'Ja 一步完成公式', moves: '1 2 2 4 2 1 2 2 7 5 4 2 8', std: "R' U2 R U R' U2 L U' R U L'" }
      ],
      mnemonic: '右下 上左兩下 → 右上 上左 → 右下 上左兩下 → 左下 (上右) 右上 上左 左上',
      doneTitle: '🎉 一步直接六面完成！',
      doneChecks: [
        '這組與階段三的角塊歸位公式完全相同！遇到 Ja 型做完就直接六面完成，連階段四都省了！'
      ],
      tip: '只要記好這一組，階段三角塊歸位和 Ja 一步捷徑可以一魚兩吃！',
      setupInverseOf: '1 2 2 4 2 1 2 2 7 5 4 2 8',
      verifyEnd: (c) => c.isFullySolved()
    }),

    // ==================== STAGE 3: 角塊歸位 ====================
    buildScenario({
      id: 's3-one-hl',
      stageId: 'stage3',
      name: '1. 已有一面「同色雙眼」',
      shortCue: '同色雙眼（或完整面）放左邊',
      holdTitle: '把「同色雙眼」（或已補滿的完整面）放在「左邊」',
      holdBullets: [
        '檢查第三層四個側面，找到左右兩顆「角塊同色」的那一面（例如左邊的 橘-紅-橘，中間邊塊不同色沒關係）。',
        '把它放到「左邊」；如果左邊已經是一整排 橘-橘-橘，這組公式也會 100% 完整保留不打亂！'
      ],
      segments: [
        { type: 'moves', label: '換右邊兩角（J-perm）', moves: '1 2 2 4 2 1 2 2 7 5 4 2 8', std: "R' U2 R U R' U2 L U' R U L'" }
      ],
      mnemonic: '右下 上左兩下 → 右上 上左 → 右下 上左兩下 → 左下 (上右) 右上 上左 左上',
      doneTitle: '四個側面全部都出現「同色雙眼」！',
      doneChecks: [
        '檢查四個側面的左右角塊，應該全部兩兩同色。',
        '轉一下上層（2）讓四面角塊對齊第一、二層顏色，如果還沒六面完成，就進入階段四！'
      ],
      tip: '不用先補滿雙眼中間就能直接做！但如果你習慣先補滿，可展開本頁下方的「補充教學」。',
      setupMoves: "R U R' U' R' F R2 U' R' U' R U R' F'",
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved() && c.areAllCornersHeadlights()
    }),

    buildScenario({
      id: 's3-no-hl',
      stageId: 'stage3',
      name: '2. 四面都沒有同色雙眼',
      shortCue: '四面角塊皆不同色（做 2 次）',
      holdTitle: '任意方向拿著即可開始',
      holdBullets: [
        '檢查四個側面，沒有任何一面的左右兩顆角塊同色（需要對角互換）。',
        '不用多背新公式，直接用同樣的 13 步公式先做一次，就會出現一組同色雙眼！'
      ],
      segments: [
        { type: 'moves', label: '第 1 段（先造出雙眼）', moves: '1 2 2 4 2 1 2 2 7 5 4 2 8', std: "R' U2 R U R' U2 L U' R U L'" },
        {
          type: 'reorient',
          rot: 'y2',
          chipLabel: '雙眼轉到左邊',
          title: '第 1 段完成！請找到雙眼並轉到左邊',
          desc: '現在四個側面中一定出現了一組「同色雙眼」（在示範方塊上落在右面）。',
          hint: '請在實體方塊上找出那組同色雙眼，旋轉整顆方塊（示範為水平轉 180°）把雙眼放到「左邊」，再按下一步！'
        },
        { type: 'moves', label: '第 2 段（四角歸位）', moves: '1 2 2 4 2 1 2 2 7 5 4 2 8', std: "R' U2 R U R' U2 L U' R U L'" }
      ],
      mnemonic: '任意方向做 1 次 (1-22-4-2-1-22-7-5-4-2-8) → 把出現的雙眼放左邊 → 再做 1 次',
      doneTitle: '四面角塊全部歸位！',
      doneChecks: [
        '四個側面現在全部都有「同色雙眼」！',
        '轉一下上層（2）對齊一、二層顏色，接著進入階段四！'
      ],
      tip: '實際操作時，若同色雙眼出現在正面或背面，同樣直接轉整顆方塊把它移到「左邊」再做第 2 段。',
      setupMoves: '6 4 5 1 5 4 2 1 3 4 2 1 5 1 6 4 3',
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved() && c.areAllCornersHeadlights()
    }),

    // ==================== STAGE 3 補充: 先補滿雙眼中間 (全部 0 個 5) ====================
    buildScenario({
      id: 's3-fill-right',
      stageId: 'stage3',
      isSupplement: true,
      name: '補充 A：目標邊塊在雙眼「右側」',
      shortCue: '雙眼放正面，目標邊塊在右邊',
      holdTitle: '把同色雙眼（橘-綠-橘）放「正面」，橘色邊塊在「右邊」',
      holdBullets: [
        '先找到唯一的同色雙眼（例如橘-綠-橘），再找橘色邊塊在哪裡。',
        '當橘色邊塊在雙眼的右側鄰面時，把雙眼朝向「正面」，橘邊會在「右邊」。'
      ],
      segments: [
        { type: 'moves', label: '補滿公式（右→前）', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" }
      ],
      mnemonic: '前轉兩下 → 上左 → 左右往下 (7 1) → 前轉兩下 → 左右往上 (8 4) → 上左 → 前轉兩下',
      doneTitle: '正面已補滿成一整排「橘-橘-橘」！',
      doneChecks: [
        '正面三格已經同色且完全不破壞角塊！',
        '接著把這面完整的橘面轉到「左邊」，回階段三做換角公式，左面整排就會穩穩保留下來！'
      ],
      tip: '這組跟階段四是完全相同的萬用公式，邊塊只會「右→前→左→右」搬動。',
      buildStartCube: () => {
        const c = new Cube().apply("R U R' U' R' F R2 U' R' U' R U R' F'");
        // O-headlights currently at L(4), O-edge at R(5). Move O-headlights to F(2) via U'
        c.move("U'"); // Now O-HL at F(2), O-edge at B(3)
        c.move('U'); c.apply("F2 U L R' F2 L' R U F2"); c.move("U'"); // move O-edge out of Back
        while (c.f[5][1] !== 'O') c.apply("F2 U L R' F2 L' R U F2");
        return c;
      },
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved() && c.f[2][0] === 'O' && c.f[2][1] === 'O' && c.f[2][2] === 'O'
    }),

    buildScenario({
      id: 's3-fill-opp',
      stageId: 'stage3',
      isSupplement: true,
      name: '補充 B：目標邊塊在雙眼「對面」',
      shortCue: '雙眼放右邊，目標邊塊在左邊',
      holdTitle: '把同色雙眼（橘-紅-橘）放「右邊」，橘色邊塊在「左邊」',
      holdBullets: [
        '發現橘色邊塊位在橘色雙眼的正對面（隔 180°）。',
        '把雙眼擺到「右邊」，此時橘色邊塊正好在「左邊」，做 1 次就從左邊飛到右邊補滿！'
      ],
      segments: [
        { type: 'moves', label: '補滿公式（左→右）', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" }
      ],
      mnemonic: '前轉兩下 → 上左 → 左右往下 (7 1) → 前轉兩下 → 左右往上 (8 4) → 上左 → 前轉兩下',
      doneTitle: '右邊已補滿成一整排「橘-橘-橘」！',
      doneChecks: [
        '左邊的橘塊一次送進右邊補滿，完全不破壞任何角塊！',
        '接著旋轉整顆方塊把完整的橘面放到「左邊」，回階段三換角。'
      ],
      tip: '因為這組公式會把「左→右」直接搬過去，所以對面情況也只要做 1 次就好！',
      buildStartCube: () => {
        const c = new Cube().apply("R U R' U' R' F R2 U' R' U' R U R' F'");
        // O-HL at L(4), O-edge at R(5). Rotate U2 -> O-HL at R(5), O-edge at L(4)!
        c.move('U2');
        return c;
      },
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved() && c.f[5][0] === 'O' && c.f[5][1] === 'O' && c.f[5][2] === 'O'
    }),

    buildScenario({
      id: 's3-fill-left',
      stageId: 'stage3',
      isSupplement: true,
      name: '補充 C：目標邊塊在雙眼「左側」',
      shortCue: '雙眼放正面，目標邊塊在左邊',
      holdTitle: '把同色雙眼（橘-藍-橘）放「正面」，橘色邊塊在「左邊」',
      holdBullets: [
        '發現橘色邊塊位在橘色雙眼的左側鄰面。',
        '把雙眼放「正面」、橘邊在「左邊」，連續做 2 次就能「左→右→前」補滿正面！'
      ],
      segments: [
        { type: 'moves', label: '第 1 次（左→右）', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" },
        { type: 'moves', label: '第 2 次（右→前）', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" }
      ],
      mnemonic: '萬用公式 (66-2-7-1-66-8-4-2-66) 連續做 2 次',
      doneTitle: '正面已補滿成一整排「橘-橘-橘」！',
      doneChecks: [
        '第 1 次把橘塊搬到右邊，第 2 次送進正面補滿！',
        '接著把完整的橘面轉到「左邊」，回階段三換角。'
      ],
      tip: '全程沿用同一組萬用公式，不用多背新口訣。',
      buildStartCube: () => {
        const c = new Cube().apply("R U R' U' R' F R2 U' R' U' R U R' F'");
        c.move("U'"); // O-HL at F(2), O-edge at B(3)
        c.move('U'); c.apply("F2 U L R' F2 L' R U F2"); c.move("U'");
        while (c.f[4][1] !== 'O') c.apply("F2 U L R' F2 L' R U F2");
        return c;
      },
      verifyEnd: (c) => c.isF2LSolved() && c.isTopFaceSolved() && c.f[2][0] === 'O' && c.f[2][1] === 'O' && c.f[2][2] === 'O'
    }),

    // ==================== STAGE 4: 邊塊歸位 (全部 0 個 5) ====================
    buildScenario({
      id: 's4-cw',
      stageId: 'stage4',
      name: '1. 三邊「順時針」循環',
      shortCue: '完整面朝後，左→右→前',
      holdTitle: '先轉 2 對齊角塊，把「已完整的那一面」朝向後面（遠離自己）',
      holdBullets: [
        '確認四個側面的角塊都已對齊下方第一、二層顏色。',
        '把已經完全拼好的一面（如藍-藍-藍）朝「後面」，觀察剩下三面邊塊：左邊色塊要到右邊、右邊要到前面、前面要到左邊（順時針）。'
      ],
      segments: [
        { type: 'moves', label: '順時針萬用公式', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" }
      ],
      mnemonic: '前轉兩下 → 上左 → 左右同時往下 (7 1) → 前轉兩下 → 左右同時往上 (8 4) → 上左 → 前轉兩下',
      doneTitle: '🎉 恭喜！整顆三階魔術方塊六面完成！',
      doneChecks: [
        '檢查全部六個面是否皆已完整還原！',
        '完全靠右手食指推 2 就能順暢完成最後收尾！'
      ],
      tip: '中間的「7 1（左右同時往下）」和「8 4（左右同時往上）」雙手一起動會非常順！',
      setupInverseOf: '6 6 2 7 1 6 6 8 4 2 6 6',
      verifyEnd: (c) => c.isFullySolved()
    }),

    buildScenario({
      id: 's4-ccw',
      stageId: 'stage4',
      name: '2. 三邊「逆時針」循環',
      shortCue: '完整面朝後，左→前→右',
      holdTitle: '把「已完整的那一面」朝向後面（遠離自己）',
      holdBullets: [
        '四面角塊對齊下方顏色，完整面（如藍-藍-藍）朝「後面」。',
        '觀察剩下三面邊塊：左邊色塊要到前面、前面要到右邊、右邊要到左邊（逆時針）。'
      ],
      segments: [
        { type: 'moves', label: '第 1 次萬用公式', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" },
        { type: 'moves', label: '第 2 次萬用公式', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" }
      ],
      mnemonic: '順時針萬用公式 (66-2-7-1-66-8-4-2-66) 連續做 2 次',
      doneTitle: '🎉 恭喜！整顆魔術方塊六面完成！',
      doneChecks: [
        '不用多背逆時針公式，也不必用 5！連續做 2 次同樣乾淨收尾！'
      ],
      tip: '做完第 1 次後，三邊就會變成順時針，直接原位接第 2 次就六面復原！',
      setupInverseOf: '6 6 2 7 1 6 6 8 4 2 6 6 6 6 2 7 1 6 6 8 4 2 6 6',
      verifyEnd: (c) => c.isFullySolved()
    }),

    buildScenario({
      id: 's4-h',
      stageId: 'stage4',
      name: '3. 對邊互換（H 型，四面皆未完整）',
      shortCue: '前↔後、左↔右互換',
      holdTitle: '四面角塊都已對齊，任意方向拿著即可開始',
      holdBullets: [
        '四個側面的角塊都已對齊一、二層，但四個邊塊都錯位。',
        '前面跟後面的邊塊互相對調、左面跟右面的邊塊也互相對調。'
      ],
      segments: [
        { type: 'moves', label: '第 1 段（先湊出完整面）', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" },
        {
          type: 'reorient',
          rot: "y'",
          chipLabel: '完整面轉到後面',
          title: '第 1 段完成！請重新比對並把完整面轉到後面',
          desc: '現在「右面」已經變成一整面完整（紅-紅-紅），剩下三面正好是順時針三邊循環！',
          hint: '請將整顆方塊逆時針旋轉 90°（把剛完成的右面轉到「後面」遠離自己），確認三邊方向後再按下一步！'
        },
        { type: 'moves', label: '第 2 段（順時針收尾）', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" }
      ],
      mnemonic: '任意方向做 1 次萬用公式 → 把出現的完整面轉到後面 → 再做 1 次即完成！',
      doneTitle: '🎉 恭喜！對邊互換（H 型）六面完成！',
      doneChecks: [
        '兩段完全只用同一組萬用公式，六面全部歸位！'
      ],
      tip: '不論你一開始選哪一面朝自己，第 1 段做完都保證是「右面」變完整，且轉到後面後剛好再做 1 次就收尾！',
      buildStartCube: () => {
        const c = new Cube();
        c.f[2][1] = 'B'; c.f[3][1] = 'G'; c.f[4][1] = 'R'; c.f[5][1] = 'O';
        return c;
      },
      verifyEnd: (c) => c.isFullySolved()
    }),

    buildScenario({
      id: 's4-z',
      stageId: 'stage4',
      name: '4. 相鄰互換（Z 型，四面皆未完整）',
      shortCue: '前↔右、後↔左相鄰互換',
      holdTitle: '四面角塊對齊，將相鄰互換的兩對擺在「前↔右、後↔左」（任意方向皆可）',
      holdBullets: [
        '四個側面的角塊都已對齊一、二層，但四個邊塊呈現相鄰兩組對調（例如前↔右、後↔左）。',
        '任意方向先做 1 次萬用公式，一定會先完成其中一面！'
      ],
      segments: [
        { type: 'moves', label: '第 1 段（先湊出完整面）', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" },
        {
          type: 'reorient',
          rot: 'y2',
          chipLabel: '完整面轉到後面',
          title: '第 1 段完成！請重新比對並把完整面轉到後面',
          desc: '現在已經有一面變完整（在示範方向中是「正面」綠-綠-綠），剩下三面為逆時針三邊循環！',
          hint: '請在實體方塊上找到變完整的那一面，旋轉整顆方塊（示範為轉 180°）把它放到「後面」遠離自己；再確認剩餘三邊是順時針（1 次）還是逆時針（2 次）！'
        },
        { type: 'moves', label: '第 2 段（第 1 次）', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" },
        { type: 'moves', label: '第 2 段（第 2 次收尾）', moves: '6 6 2 7 1 6 6 8 4 2 6 6', std: "F2 U L R' F2 L' R U F2" }
      ],
      mnemonic: '先做 1 次萬用公式 → 找出完整面放到後面 → 依剩餘三邊方向做 1 次（順）或 2 次（逆）',
      doneTitle: '🎉 恭喜！相鄰互換（Z 型）六面完成！',
      doneChecks: [
        '全部六個面都已完全復原！'
      ],
      tip: '小提示：如果你一開始把相鄰互換的兩組改擺成「前↔左、後↔右」，第 1 段做完後剩下三邊會變順時針，少轉一次喔！',
      buildStartCube: () => {
        const c = new Cube();
        c.f[2][1] = 'R'; c.f[5][1] = 'G'; c.f[3][1] = 'O'; c.f[4][1] = 'B';
        return c;
      },
      verifyEnd: (c) => c.isFullySolved()
    })
  ];

  function getStageById(id) {
    return STAGES.find((s) => s.id === id) || null;
  }

  function getScenariosByStage(stageId) {
    return SCENARIOS.filter((s) => s.stageId === stageId);
  }

  function getScenarioById(id) {
    return SCENARIOS.find((s) => s.id === id) || null;
  }

  /**
   * Compute all cube snapshots along a scenario's timeline:
   * snapshots[0] = initial state (before step 0)
   * snapshots[i + 1] = state after applying timeline[i]
   */
  function computeSnapshots(scenario) {
    const start = createInitialCube(scenario);
    const snaps = [start.clone()];
    const cur = start.clone();
    for (const step of scenario.timeline) {
      if (step.type === 'move') {
        cur.move(step.move);
      } else if (step.type === 'reorient') {
        cur.move(step.rot);
      }
      snaps.push(cur.clone());
    }
    return snaps;
  }

  return {
    STAGES,
    SCENARIOS,
    getStageById,
    getScenariosByStage,
    getScenarioById,
    createInitialCube,
    computeSnapshots
  };
});
