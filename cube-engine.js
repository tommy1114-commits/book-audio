/**
 * 3x3 Rubik's Cube Engine (54-sticker exact simulation)
 * Supports user's 1-8 move notation plus whole-cube y rotations (y, y', y2) for re-orienting front face.
 *
 * Face indices:
 *   0 = U (Top, Yellow)
 *   1 = D (Bottom, White)
 *   2 = F (Front)
 *   3 = B (Back)
 *   4 = L (Left)
 *   5 = R (Right)
 *
 * Each face is a 9-element array (row-major, looking straight at that face):
 *   0 1 2
 *   3 4 5
 *   6 7 8
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CubeEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MOVE_META = {
    '1': { num: '1', letter: "R'", name: '右層逆時針', desc: '右邊往下轉', layer: 'R', dir: 'down', isFive: false },
    '2': { num: '2', letter: 'U',  name: '上層順時針', desc: '上面往左轉', layer: 'U', dir: 'cw',   isFive: false },
    '3': { num: '3', letter: "F'", name: '前層逆時針', desc: '正面逆時針轉', layer: 'F', dir: 'ccw',  isFive: false },
    '4': { num: '4', letter: 'R',  name: '右層順時針', desc: '右邊往上轉', layer: 'R', dir: 'up',   isFive: false },
    '5': { num: '5', letter: "U'", name: '上層逆時針', desc: '上面往右轉', layer: 'U', dir: 'ccw',  isFive: true  },
    '6': { num: '6', letter: 'F',  name: '前層順時針', desc: '正面順時針轉', layer: 'F', dir: 'cw',   isFive: false },
    '7': { num: '7', letter: 'L',  name: '左層順時針', desc: '左邊往下轉', layer: 'L', dir: 'down', isFive: false },
    '8': { num: '8', letter: "L'", name: '左層逆時針', desc: '左邊往上轉', layer: 'L', dir: 'up',   isFive: false }
  };

  const LETTER_TO_NUM = {
    "R'": '1', 'U': '2', "F'": '3', 'R': '4',
    "U'": '5', 'F': '6', 'L': '7', "L'": '8'
  };

  class Cube {
    constructor(scheme) {
      // Standard scheme: U=Y, D=W, F=G, B=B, L=O, R=R
      const cols = scheme || ['Y', 'W', 'G', 'B', 'O', 'R'];
      this.f = cols.map((c) => Array(9).fill(c));
    }

    clone() {
      const c = new Cube();
      c.f = this.f.map((face) => face.slice());
      return c;
    }

    _rotCW(faceIdx) {
      const t = this.f[faceIdx].slice();
      const map = [6, 3, 0, 7, 4, 1, 8, 5, 2];
      for (let i = 0; i < 9; i++) this.f[faceIdx][i] = t[map[i]];
    }

    _rotCCW(faceIdx) {
      this._rotCW(faceIdx);
      this._rotCW(faceIdx);
      this._rotCW(faceIdx);
    }

    _cycle(f1, i1, f2, i2, f3, i3, f4, i4) {
      const t = i4.map((idx) => this.f[f4][idx]);
      for (let k = 0; k < 3; k++) this.f[f4][i4[k]] = this.f[f3][i3[k]];
      for (let k = 0; k < 3; k++) this.f[f3][i3[k]] = this.f[f2][i2[k]];
      for (let k = 0; k < 3; k++) this.f[f2][i2[k]] = this.f[f1][i1[k]];
      for (let k = 0; k < 3; k++) this.f[f1][i1[k]] = t[k];
    }

    move(token) {
      // Accept 1-8 or standard Singmaster (U, U', U2, R, R', R2, L, L', L2, F, F', F2, D, D', D2, y, y', y2)
      const m = MOVE_META[token] ? MOVE_META[token].letter : token;
      switch (m) {
        case 'U':
          this._rotCW(0);
          this._cycle(2, [0, 1, 2], 4, [0, 1, 2], 3, [0, 1, 2], 5, [0, 1, 2]);
          break;
        case "U'":
          this.move('U'); this.move('U'); this.move('U');
          break;
        case 'U2':
          this.move('U'); this.move('U');
          break;
        case 'R':
          this._rotCW(5);
          this._cycle(2, [2, 5, 8], 0, [2, 5, 8], 3, [6, 3, 0], 1, [2, 5, 8]);
          break;
        case "R'":
          this.move('R'); this.move('R'); this.move('R');
          break;
        case 'R2':
          this.move('R'); this.move('R');
          break;
        case 'L':
          this._rotCW(4);
          this._cycle(0, [0, 3, 6], 2, [0, 3, 6], 1, [0, 3, 6], 3, [8, 5, 2]);
          break;
        case "L'":
          this.move('L'); this.move('L'); this.move('L');
          break;
        case 'L2':
          this.move('L'); this.move('L');
          break;
        case 'F':
          this._rotCW(2);
          this._cycle(0, [6, 7, 8], 5, [0, 3, 6], 1, [2, 1, 0], 4, [8, 5, 2]);
          break;
        case "F'":
          this.move('F'); this.move('F'); this.move('F');
          break;
        case 'F2':
          this.move('F'); this.move('F');
          break;
        case 'D':
          this._rotCW(1);
          this._cycle(2, [6, 7, 8], 5, [6, 7, 8], 3, [6, 7, 8], 4, [6, 7, 8]);
          break;
        case "D'":
          this.move('D'); this.move('D'); this.move('D');
          break;
        case 'D2':
          this.move('D'); this.move('D');
          break;
        case 'y': {
          // Whole cube rotates clockwise when viewed from top (R becomes F, F becomes L, L becomes B, B becomes R)
          this._rotCW(0);
          this._rotCCW(1);
          const oldF = this.f[2];
          this.f[2] = this.f[5];
          this.f[5] = this.f[3];
          this.f[3] = this.f[4];
          this.f[4] = oldF;
          break;
        }
        case "y'":
          this.move('y'); this.move('y'); this.move('y');
          break;
        case 'y2':
          this.move('y'); this.move('y');
          break;
        default:
          throw new Error('Unknown move: ' + token);
      }
      return this;
    }

    apply(seq) {
      const tokens = Array.isArray(seq) ? seq : String(seq).trim().split(/\s+/).filter(Boolean);
      for (const t of tokens) this.move(t);
      return this;
    }

    // Check F2L solved (relative to current face centers so whole-cube y rotations stay valid!)
    isF2LSolved() {
      const dCol = this.f[1][4];
      for (let i = 0; i < 9; i++) if (this.f[1][i] !== dCol) return false;
      for (const s of [2, 3, 4, 5]) {
        const c = this.f[s][4];
        for (let i = 3; i < 9; i++) if (this.f[s][i] !== c) return false;
      }
      return true;
    }

    isYellowCrossSolved() {
      const u = this.f[0][4];
      return this.f[0][1] === u && this.f[0][3] === u && this.f[0][5] === u && this.f[0][7] === u;
    }

    isTopFaceSolved() {
      const u = this.f[0][4];
      return this.f[0].every((x) => x === u);
    }

    areAllCornersHeadlights() {
      return [2, 3, 4, 5].every((s) => this.f[s][0] === this.f[s][2]);
    }

    isFullySolved() {
      return this.f.every((face) => face.every((x) => x === face[4]));
    }

    isFullySolvedUpToU() {
      for (let k = 0; k < 4; k++) {
        const t = this.clone();
        for (let i = 0; i < k; i++) t.move('U');
        if (t.isFullySolved()) return true;
      }
      return false;
    }

    /**
     * Extract top-down 5x5 view data:
     *   top: 3x3 array of color letters (row 0 = back, row 2 = front)
     *   back: [left, mid, right] as viewed from top (so B[2], B[1], B[0])
     *   front: [left, mid, right] as viewed from top (so F[0], F[1], F[2])
     *   left: [top(back), mid, bottom(front)] as viewed from top (so L[0], L[1], L[2])
     *   right: [top(back), mid, bottom(front)] as viewed from top (so R[2], R[1], R[0])
     */
    getTopView() {
      return {
        top: [
          [this.f[0][0], this.f[0][1], this.f[0][2]],
          [this.f[0][3], this.f[0][4], this.f[0][5]],
          [this.f[0][6], this.f[0][7], this.f[0][8]]
        ],
        back:  [this.f[3][2], this.f[3][1], this.f[3][0]],
        front: [this.f[2][0], this.f[2][1], this.f[2][2]],
        left:  [this.f[4][0], this.f[4][1], this.f[4][2]],
        right: [this.f[5][2], this.f[5][1], this.f[5][0]]
      };
    }

    /**
     * Get the 4 side faces (3x3 each, looking straight at each face) for side-view comparison.
     */
    getSideViews() {
      return {
        front: this.f[2].slice(),
        right: this.f[5].slice(),
        back:  this.f[3].slice(),
        left:  this.f[4].slice()
      };
    }
  }

  function invertSeq(seq) {
    const tokens = Array.isArray(seq) ? seq.slice() : String(seq).trim().split(/\s+/).filter(Boolean);
    return tokens.reverse().map((tok) => {
      const m = MOVE_META[tok] ? MOVE_META[tok].letter : tok;
      if (m.endsWith("'")) return m.slice(0, -1);
      if (m.endsWith('2')) return m;
      return m + "'";
    });
  }

  function countFives(steps) {
    let n = 0;
    for (const s of steps) {
      if (typeof s === 'string') {
        if (s === '5') n++;
      } else if (s && s.type === 'move' && s.move === '5') {
        n++;
      }
    }
    return n;
  }

  /**
   * Expand a segment move list (digits '1'..'8') into individual 90-degree step objects,
   * automatically annotating consecutive identical digits (e.g. '2', '2') as 180-degree pairs.
   */
  function expandMoves(digitString, segmentIndex, segmentLabel) {
    const raw = String(digitString).trim().split(/\s+/).filter(Boolean);
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const d = raw[i];
      if (!MOVE_META[d]) throw new Error('Invalid digit move: ' + d);
      const isPairFirst = i + 1 < raw.length && raw[i + 1] === d && !(i > 0 && raw[i - 1] === d);
      const isPairSecond = i > 0 && raw[i - 1] === d && !(i > 1 && raw[i - 2] === d);
      let pairInfo = null;
      if (isPairFirst) pairInfo = { part: 1, total: 2, label: `${d} ${d}（第 1 下）` };
      else if (isPairSecond) pairInfo = { part: 2, total: 2, label: `${d} ${d}（第 2 下）` };
      out.push({
        type: 'move',
        move: d,
        meta: MOVE_META[d],
        pairInfo,
        segmentIndex,
        segmentLabel
      });
    }
    return out;
  }

  return {
    Cube,
    MOVE_META,
    LETTER_TO_NUM,
    invertSeq,
    countFives,
    expandMoves
  };
});
