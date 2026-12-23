/* 逻辑层：状态机、拣字排版、上墨、揭纸、评分
   一个状态只允许一套操作，避免越界；所有坐标用 getBoundingClientRect 求差，
   不依赖 offsetLeft，免得被边框与缩放带偏。 */

(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var LV = DATA.levels;

  var S = {
    phase: 'intro',
    li: 0,
    held: null,
    cells: [],
    cols: [],
    geom: [],
    ink: [],
    overflow: 0,
    aligned: false,
    t0: 0,
    elapsed: 0,
    timer: null,
    hintT: null,
    drawing: false,
    last: null,
    lastCol: null,
    rot: 0,
    drag: null,
    carveCell: null,
    brushAt: 0,
    hist: [],
    e: null
  };

  /* ---------------- 通用 ---------------- */
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function fmt(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }

  function showScreen(name) {
    ['s-intro', 's-guide', 's-game', 's-result', 's-done'].forEach(function (id) {
      $(id).classList.remove('active');
    });
    $('s-' + name).classList.add('active');
  }

  function defaultHint() {
    switch (S.phase) {
      case 'pick': return '拣一枚字模，点入版框';
      case 'ink': return '顺界行竖刷，勿横拖';
      case 'print': return '覆纸已毕，可以揭纸';
      case 'reveal': return '成页';
      default: return '';
    }
  }

  function flashHint(msg, warn) {
    var h = $('hint-text');
    h.textContent = msg;
    if (warn) h.classList.add('warn');
    clearTimeout(S.hintT);
    S.hintT = setTimeout(function () {
      h.classList.remove('warn');
      h.textContent = defaultHint();
    }, 1700);
  }

  /* ---------------- 开局 ---------------- */
  function setPhase(p) {
    S.phase = p;
    var fp = document.querySelector('.frame-panel');
    var work = document.querySelector('.work');
    if (fp) fp.dataset.phase = p;
    if (work) work.dataset.phase = p;
  }

  function startLevel(i) {
    var lv = LV[i];
    S.li = i;
    S.phase = 'pick';
    S.held = null;
    S.overflow = 0;
    S.aligned = false;
    S.carveCell = null;
    S.drawing = false;
    S.lastCol = null;
    S.cells = [];
    S.cols = [];
    S.rot = 0;
    setPhase('pick');

    $('lv-badge').textContent = lv.name;
    $('poem-title').textContent = lv.author;
    $('hint-text').textContent = '拣一枚字模，点入版框';
    $('hint-text').classList.remove('warn');
    $('timer').classList.remove('warn');
    $('timer').textContent = lv.timeLimit ? fmt(lv.timeLimit * 1000) : '0:00';

    showScreen('game');

    var board = $('board');
    board.innerHTML = '';
    board.classList.remove('aligned');

    var chars = lv.text.split('');
    var k = 0;
    lv.cols.forEach(function (n) {
      var col = document.createElement('div');
      col.className = 'col';
      for (var j = 0; j < n; j++) {
        var cell = document.createElement('div');
        cell.className = 'cell empty';
        cell.dataset.idx = k;
        cell.dataset.target = chars[k];
        if (lv.missing && chars[k] === lv.missing) cell.classList.add('missing');
        col.appendChild(cell);
        S.cells.push({ el: cell, target: chars[k], ch: '', tile: null, jx: 0, jy: 0 });
        k++;
      }
      board.appendChild(col);
      S.cols.push(col);
    });

    var ms = $('ms');
    ms.innerHTML = '';
    k = 0;
    lv.cols.forEach(function (n) {
      var c = document.createElement('div');
      c.className = 'ms-col';
      for (var j = 0; j < n; j++) {
        var sp = document.createElement('span');
        sp.textContent = chars[k];
        c.appendChild(sp);
        k++;
      }
      ms.appendChild(c);
    });

    S.ink = [];
    for (var c2 = 0; c2 < S.cols.length; c2++) S.ink.push(0);

    buildTray(lv, chars);

    var paper = $('paper');
    paper.classList.remove('covered');
    paper.style.clipPath = '';
    $('seal').classList.remove('stamp');
    clearCanvas();
    document.querySelector('.frame-panel').dataset.phase = 'pick';

    updateOps();
    measure();
    startTimer();
  }

  function buildTray(lv, chars) {
    var disc = $('disc');
    Array.prototype.slice.call(disc.querySelectorAll('.tile')).forEach(function (t) { t.remove(); });

    var pool = chars.slice();
    if (lv.missing) {
      var at = pool.indexOf(lv.missing);
      if (at >= 0) pool.splice(at, 1);
    }
    pool = shuffle(pool.concat(lv.decoys));

    pool.forEach(function (ch) {
      var t = document.createElement('div');
      t.className = 'tile';
      t.textContent = ch;
      disc.appendChild(t);
    });

    layoutTiles();
    S.rot = 0;
    applyRot();
  }

  function layoutTiles() {
    var stage = $('disc-stage');
    var disc = $('disc');
    var size = stage.clientWidth || 372;
    var tiles = Array.prototype.slice.call(disc.querySelectorAll('.tile'));
    var n = tiles.length;
    if (!n) return;

    // 窄窗口下轮盘放不开，退回平铺字匣（与 CSS 断点保持一致，避免来回切换）
    var flat = window.innerWidth <= 980 || window.innerHeight <= 620;
    stage.classList.toggle('flat', flat);
    disc.classList.toggle('flat', flat);
    if (flat) {
      tiles.forEach(function (t) { t.style.left = ''; t.style.top = ''; });
      return;
    }

    var tw = tiles[0].offsetWidth || 46;
    var need = (n * (tw + 10)) / (2 * Math.PI) + 26;
    var maxR = size / 2 - tw / 2 - 8;
    var r = Math.max(62, Math.min(need, maxR));
    var step = 360 / n;
    tiles.forEach(function (t, i) {
      var a = (-90 + step * i) * Math.PI / 180;
      t.style.left = (size / 2 + r * Math.cos(a) - tw / 2) + 'px';
      t.style.top = (size / 2 + r * Math.sin(a) - tw / 2) + 'px';
    });
  }

  function applyRot() {
    $('disc').style.setProperty('--rot', S.rot + 'deg');
  }

  /* ---------------- 版框与坐标 ---------------- */
  function clearCanvas() {
    var c = $('ink-canvas');
    var ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
  }

  function measure() {
    var canvas = $('ink-canvas');
    var cr = canvas.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cr.width * dpr);
    canvas.height = Math.round(cr.height * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    S.ctx = ctx;

    S.geom = S.cols.map(function (col) {
      var r = col.getBoundingClientRect();
      return { x: r.left - cr.left, y: r.top - cr.top, w: r.width, h: r.height };
    });
  }

  function colAt(x) {
    for (var i = 0; i < S.geom.length; i++) {
      var g = S.geom[i];
      if (x >= g.x - 2 && x <= g.x + g.w + 2) return i;
    }
    return null;
  }

  /* ---------------- 拣字与排版 ---------------- */
  function onDiscClick(e) {
    var t = e.target.closest('.tile');
    if (!t || S.phase !== 'pick') return;
    if (S.held === t) {
      t.classList.remove('held');
      S.held = null;
      return;
    }
    if (S.held) S.held.classList.remove('held');
    S.held = t;
    t.classList.add('held');
    SND.tile();
    flashHint('此字已取在手上，点版框空位');
  }

  function onBoardClick(e) {
    var cellEl = e.target.closest('.cell');
    if (!cellEl || S.phase !== 'pick') return;
    var idx = +cellEl.dataset.idx;
    var cell = S.cells[idx];

    if (cell.ch) { takeBack(idx); return; }

    if (cellEl.classList.contains('missing')) {
      openCarve(idx);
      return;
    }

    if (!S.held) {
      flashHint('先在字盘里拣一枚字', true);
      return;
    }

    place(idx, S.held.textContent, S.held);
  }

  function place(idx, ch, tile) {
    var cell = S.cells[idx];
    var cellEl = cell.el;
    cell.ch = ch;
    cell.tile = tile || null;
    cell.jx = Math.round((Math.random() * 6 - 3) * 10) / 10;
    cell.jy = Math.round((Math.random() * 6 - 3) * 10) / 10;

    cellEl.classList.remove('empty', 'wrong', 'missing');
    cellEl.classList.add('filled', 'mirror');
    cellEl.style.setProperty('--jx', cell.jx + 'px');
    cellEl.style.setProperty('--jy', cell.jy + 'px');
    cellEl.innerHTML = '<span class="glyph">' + ch + '</span>';

    if (tile) {
      tile.classList.remove('held');
      tile.classList.add('used');
    }
    S.held = null;
    SND.place();

    if (LV[S.li].check && ch !== cell.target) {
      setTimeout(function () {
        if (cell.ch && cell.ch !== cell.target) {
          cellEl.classList.add('wrong');
          SND.wrong();
          flashHint('此格不该用此字，点一下可取回', true);
        }
      }, 520);
    }

    updateOps();
  }

  function takeBack(idx) {
    var cell = S.cells[idx];
    if (!cell.ch) return;
    cell.el.classList.remove('filled', 'mirror', 'revealed', 'wrong');
    cell.el.classList.add('empty');
    if (LV[S.li].missing && cell.target === LV[S.li].missing) cell.el.classList.add('missing');
    cell.el.innerHTML = '';
    cell.el.style.removeProperty('--jx');
    cell.el.style.removeProperty('--jy');
    if (cell.tile) cell.tile.classList.remove('used');
    cell.ch = '';
    cell.tile = null;
    SND.take();
    updateOps();
  }

  function updateOps() {
    var total = S.cells.length;
    var filled = S.cells.filter(function (c) { return !!c.ch; }).length;
    var all = total > 0 && filled === total;
    var pick = S.phase === 'pick';

    $('btn-align').disabled = !(pick && all && !S.aligned);
    $('btn-ink').disabled = !(pick && all);
  }

  function align() {
    if (S.phase !== 'pick' || S.aligned) return;
    var filled = S.cells.filter(function (c) { return !!c.ch; }).length;
    if (filled !== S.cells.length) return;
    S.aligned = true;
    $('board').classList.add('aligned');
    S.cells.forEach(function (c) {
      c.el.style.setProperty('--jx', '0px');
      c.el.style.setProperty('--jy', '0px');
    });
    SND.place();
    flashHint('以平板按其面，字平如砥');
    updateOps();
  }

  /* ---------------- 补刻 ---------------- */
  function openCarve(idx) {
    var lv = LV[S.li];
    if (!lv.missing) return;
    S.carveCell = idx;
    var opts = $('carve-opts');
    opts.innerHTML = '';

    var pool = shuffle([lv.missing].concat(lv.decoys.filter(function (d) { return d !== lv.missing; }).slice(0, 2)));
    if (pool.length < 3) pool.push('刻');

    pool.forEach(function (ch) {
      var b = document.createElement('button');
      b.textContent = ch;
      b.onclick = function () {
        if (ch === lv.missing) {
          $('carve-layer').classList.remove('show');
          var cellEl = S.cells[idx].el;
          cellEl.classList.remove('missing');
          place(idx, ch, null);
          SND.right();
          flashHint('旋刻而成，字已入版');
        } else {
          SND.wrong();
          flashHint('字形不对，再认一认', true);
        }
      };
      opts.appendChild(b);
    });

    $('carve-layer').classList.add('show');
  }

  /* ---------------- 上墨 ---------------- */
  function enterInk() {
    if (S.phase !== 'pick') return;
    setPhase('ink');
    $('btn-align').disabled = true;
    $('btn-ink').disabled = true;
    $('btn-paper').disabled = false;
    $('btn-peel').disabled = true;
    measure();
    flashHint('按住鼠标，顺界行上下竖刷');
  }

  function posOf(e) {
    var r = $('ink-canvas').getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function onInkDown(e) {
    if (S.phase !== 'ink') return;
    e.preventDefault();
    S.drawing = true;
    S.last = posOf(e);
    S.lastCol = colAt(S.last.x);
    dot(S.last);
    if (S.lastCol !== null) addInk(S.lastCol, 6);
  }

  function onInkMove(e) {
    if (!S.drawing || S.phase !== 'ink') return;
    e.preventDefault();
    var p = posOf(e);
    var dx = p.x - S.last.x;
    var dy = p.y - S.last.y;
    var col = colAt(p.x);

    if (col !== null && S.lastCol !== null && col !== S.lastCol) {
      if (Math.abs(dx) > 16) overflow();
    } else if (col !== null) {
      addInk(col, Math.abs(dy));
      stroke(S.last, p, col);
    }

    S.last = p;
    S.lastCol = col;
  }

  function onInkUp() {
    S.drawing = false;
    S.lastCol = null;
  }

  function addInk(col, d) {
    var g = S.geom[col];
    if (!g) return;
    S.ink[col] = Math.min(1.15, (S.ink[col] || 0) + d / g.h * 1.5);
    if (Date.now() - S.brushAt > 110) {
      SND.brush();
      S.brushAt = Date.now();
    }
  }

  function stroke(a, b, col) {
    var g = S.geom[col];
    var ctx = S.ctx;
    if (!g || !ctx) return;
    var cx = g.x + g.w / 2;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(8, g.w - 16);
    ctx.strokeStyle = 'rgba(24, 20, 16, 0.30)';
    ctx.beginPath();
    ctx.moveTo(cx, a.y);
    ctx.lineTo(cx, b.y);
    ctx.stroke();
  }

  function dot(p) {
    var ctx = S.ctx;
    if (!ctx) return;
    ctx.fillStyle = 'rgba(26, 22, 18, 0.18)';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 12, 0, Math.PI * 2);
    ctx.fill();
  }

  function overflow() {
    S.overflow++;
    SND.wrong();
    flashHint('横刷溢墨，字口糊了', true);
    var f = $('frame');
    f.style.transition = 'box-shadow .12s';
    f.style.boxShadow = '0 0 0 3px rgba(163,58,34,.55), inset 0 0 30px rgba(163,58,34,.25)';
    setTimeout(function () { f.style.boxShadow = ''; }, 260);
  }

  /* ---------------- 覆纸与揭纸 ---------------- */
  function coverPaper() {
    if (S.phase !== 'ink') return;
    setPhase('print');
    $('paper').classList.add('covered');
    $('btn-paper').disabled = true;
    $('btn-peel').disabled = false;
    SND.paper();
    flashHint('纸已覆上，点揭纸');
  }

  function peel() {
    if (S.phase !== 'print') return;
    setPhase('reveal');
    stopTimer();
    $('btn-peel').disabled = true;
    flashHint('成页');

    var paper = $('paper');
    var frame = $('frame');
    var fr = frame.getBoundingClientRect();
    var W = fr.width || 1;
    var done = S.cols.map(function () { return false; });
    var t0 = performance.now();
    var dur = 900;
    var sounded = false;

    function step(now) {
      var p = Math.min(1, (now - t0) / dur);
      paper.style.clipPath = 'inset(0 ' + (p * 100).toFixed(2) + '% 0 0)';

      for (var i = 0; i < S.cols.length; i++) {
        if (done[i]) continue;
        var r = S.cols[i].getBoundingClientRect();
        var reach = fr.right - r.left;
        if (p * W >= reach - 4) {
          done[i] = true;
          revealCol(i);
          if (!sounded) { SND.paper(); sounded = true; }
        }
      }

      if (p < 1) {
        requestAnimationFrame(step);
      } else {
        paper.style.clipPath = 'inset(0 0 0 100%)';
        paper.classList.remove('covered');
        setTimeout(function () { paper.style.clipPath = ''; }, 400);
        stamp();
      }
    }
    requestAnimationFrame(step);
  }

  function revealCol(i) {
    Array.prototype.slice.call(S.cols[i].querySelectorAll('.cell')).forEach(function (c) {
      c.classList.add('revealed');
    });
  }

  function stamp() {
    $('seal').classList.add('stamp');
    SND.stamp();
    setTimeout(showCard, 760);
  }

  /* ---------------- 计时 ---------------- */
  function startTimer() {
    stopTimer();
    S.t0 = Date.now();
    S.elapsed = 0;
    $('timer').textContent = LV[S.li].timeLimit ? fmt(LV[S.li].timeLimit * 1000) : '0:00';
    S.timer = setInterval(tick, 200);
  }

  function tick() {
    var lv = LV[S.li];
    S.elapsed = Date.now() - S.t0;
    if (lv.timeLimit) {
      var left = lv.timeLimit * 1000 - S.elapsed;
      $('timer').textContent = fmt(Math.max(0, left));
      if (left <= 15000) $('timer').classList.add('warn');
      if (left <= 0) {
        stopTimer();
        SND.wrong();
        showResult(computeScore(), 'timeout');
      }
    } else {
      $('timer').textContent = fmt(S.elapsed);
    }
  }

  function stopTimer() {
    if (S.timer) { clearInterval(S.timer); S.timer = null; }
  }

  /* ---------------- 评分与结算 ---------------- */
  function computeScore() {
    var lv = LV[S.li];
    var total = S.cells.length || 1;

    var correct = S.cells.filter(function (c) { return c.ch && c.ch === c.target; }).length;
    var A = correct / total;

    var B;
    if (S.aligned) {
      B = 1;
    } else {
      var jitter = S.cells.reduce(function (s, c) {
        return s + (c.ch ? Math.abs(c.jx) + Math.abs(c.jy) : 0);
      }, 0) / total;
      B = Math.max(0.35, 1 - jitter / 10);
    }

    var cov = 0;
    if (S.ink.length) {
      cov = S.ink.reduce(function (s, v) { return s + Math.min(1, v); }, 0) / S.ink.length;
    }
    var C = Math.max(0, Math.min(1, 1 - Math.abs(cov - 0.92) / 0.92 - 0.25 * S.overflow));

    var dur = S.elapsed / 1000;
    var D = Math.max(0, Math.min(1, 1 - (dur - lv.base) / (lv.base * 0.7)));

    var total100 = Math.round((0.4 * A + 0.2 * B + 0.2 * C + 0.2 * D) * 100);
    return { A: A, B: B, C: C, D: D, total: total100 };
  }

  function gradeOf(score) {
    for (var i = 0; i < DATA.grades.length; i++) {
      if (score >= DATA.grades[i].min) return DATA.grades[i];
    }
    return DATA.grades[DATA.grades.length - 1];
  }

  function showResult(sc, reason) {
    var lv = LV[S.li];
    var g = gradeOf(sc.total);

    $('r-grade').textContent = g.name;
    $('r-total').textContent = sc.total;
    $('r-poem').textContent = lv.author + '　' + lv.text;
    $('r-say').textContent = (reason === 'timeout' ? '逾时收版，' : '') + g.say;

    var rows = [
      ['准确', Math.round(sc.A * 40), 40],
      ['整齐', Math.round(sc.B * 20), 20],
      ['墨色', Math.round(sc.C * 20), 20],
      ['用时', Math.round(sc.D * 20), 20]
    ];
    $('r-scores').innerHTML = rows.map(function (r) {
      return '<li><span>' + r[0] + '</span><span>' + r[1] + ' / ' + r[2] + '</span></li>';
    }).join('');

    $('btn-next').disabled = (g.name === '废页') || (S.li >= LV.length - 1);
    // 末版：可装订成书
    if (S.li >= LV.length - 1 && g.name !== '废页') {
      $('btn-next').disabled = false;
      $('btn-next').textContent = '装订成书';
      $('btn-next').dataset.mode = 'bind';
    } else {
      $('btn-next').textContent = '下一版';
      $('btn-next').dataset.mode = 'next';
    }
    S.hist[S.li] = {
      name: lv.name,
      poem: lv.author,
      total: sc.total,
      grade: g.name
    };

    stopTimer();
    $('card-layer').classList.remove('show');
    showScreen('result');
    SND.done();
  }

  function showDone() {
    var sum = 0, n = 0, html = '';
    for (var i = 0; i < LV.length; i++) {
      var h = S.hist[i];
      if (!h) continue;
      sum += h.total;
      n++;
      html += '<li><span class="d-no">' + h.name + '</span>' +
        '<span class="d-poem">' + h.poem + '</span>' +
        '<span class="d-score">' + h.total + '</span>' +
        '<span class="d-grade">' + h.grade + '</span></li>';
    }
    var avg = n ? Math.round(sum / n) : 0;
    var g = gradeOf(avg);
    $('done-list').innerHTML = html;
    $('done-avg').textContent = avg;
    $('done-grade').textContent = g.name;
    $('done-tip').textContent = avg >= 90
      ? '三页皆善本，纸墨相宜，可装为一册。'
      : (avg >= 75 ? '三页俱全，字口清朗，尚可再校一遍。' : '三页已备，笔画间还有收拾的余地。');
    stopTimer();
    showScreen('done');
    SND.done();
  }

  function showCard() {
    var lv = LV[S.li];
    $('kcard-title').textContent = lv.card.title;
    $('kcard-body').textContent = lv.card.body;
    $('kcard-src').textContent = lv.card.src;
    $('card-layer').classList.add('show');
  }

  /* ---------------- 绑定 ---------------- */
  function bind() {
    $('btn-start').onclick = function () { SND.unlock(); S.hist = []; startLevel(0); };
    $('btn-guide').onclick = function () { showScreen('guide'); };
    $('btn-guide-back').onclick = function () { showScreen('intro'); };

    $('btn-quit').onclick = function () {
      window.open('', '_self');
      window.close();
      setTimeout(function () {
        var n = document.querySelector('.intro-note');
        if (n) n.textContent = '浏览器不允许脚本关页，按 Alt+F4 或直接关掉标签页即可退出。';
      }, 260);
    };

    $('btn-back').onclick = function () {
      stopTimer();
      S.phase = 'intro';
      $('card-layer').classList.remove('show');
      $('carve-layer').classList.remove('show');
      showScreen('intro');
    };

    $('btn-align').onclick = align;
    $('btn-ink').onclick = enterInk;
    $('btn-paper').onclick = coverPaper;
    $('btn-peel').onclick = peel;

    $('kcard-ok').onclick = function () {
      $('card-layer').classList.remove('show');
      showResult(computeScore(), 'ok');
    };

    $('btn-again').onclick = function () { startLevel(S.li); };
    $('btn-next').onclick = function () {
      if (this.dataset.mode === 'bind') { showDone(); return; }
      if (S.li < LV.length - 1) startLevel(S.li + 1);
    };
    $('btn-restart').onclick = function () { SND.unlock(); S.hist = []; startLevel(0); };
    $('btn-done-home').onclick = function () {
      stopTimer();
      setPhase('intro');
      showScreen('intro');
    };
    $('btn-home').onclick = function () {
      stopTimer();
      S.phase = 'intro';
      showScreen('intro');
    };

    $('disc').addEventListener('click', onDiscClick);
    $('board').addEventListener('click', onBoardClick);

    $('rot-l').onclick = function () { S.rot -= 22; applyRot(); SND.tile(); };
    $('rot-r').onclick = function () { S.rot += 22; applyRot(); SND.tile(); };

    var stage = $('disc-stage');
    stage.addEventListener('pointerdown', function (e) {
      if (e.target.closest('.tile')) return;
      S.drag = { x: e.clientX, rot: S.rot };
      try { stage.setPointerCapture(e.pointerId); } catch (err) { }
    });
    stage.addEventListener('pointermove', function (e) {
      if (!S.drag) return;
      S.rot = S.drag.rot + (e.clientX - S.drag.x) * 0.35;
      applyRot();
    });
    stage.addEventListener('pointerup', function () { S.drag = null; });
    stage.addEventListener('pointercancel', function () { S.drag = null; });

    var canvas = $('ink-canvas');
    canvas.addEventListener('pointerdown', onInkDown);
    canvas.addEventListener('pointermove', onInkMove);
    window.addEventListener('pointerup', onInkUp);

    var rt = null;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () {
        if (!$('s-game').classList.contains('active')) return;
        layoutTiles();
        measure();
      }, 160);
    });
  }

  document.addEventListener('DOMContentLoaded', bind);
})();
