/* ==========================================================================
   构成主义刷题 · 运行时
   依赖：window.STG（由 生成器.html 注入），可选 window.BANK_B64（外置题库）
   ========================================================================== */
(function () {
  "use strict";

  /* ---------------- 常数与工具 ---------------- */
  var PAPER = "#E9E0CC";
  var KEY = "stg_brush_v2_" + ((window.STG && STG.meta && STG.meta.slug) || "default");

  // 题型定义；主观题按「简答 / 论述」拆成两个可独立开关的题型键
  var TYPE_DEF = {
    s: { mode: "single", name: "单项选择", short: "单选", mark: "S" },
    m: { mode: "multi", name: "多项选择", short: "多选", mark: "M" },
    j: { mode: "single", name: "判断题", short: "判断", mark: "J" },
    p: { mode: "point", name: "主观题", short: "主观", mark: "P" },
    "p:简答": { mode: "point", name: "简答题", short: "简答", mark: "P" },
    "p:论述": { mode: "point", name: "论述题", short: "论述", mark: "P" }
  };

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function letter(i) { return String.fromCharCode(65 + i); }
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function hash(s) {
    var h = 5381, i = s.length;
    while (i) h = ((h << 5) + h) ^ s.charCodeAt(--i);
    return (h >>> 0).toString(36);
  }
  function qid(q) { return q.t + hash(q.q); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------------- 题库合并 ---------------- */
  var META = (window.STG && STG.meta) || {};
  var QUESTIONS = ((window.STG && STG.questions) || []).slice();
  if (window.BANK_B64) {
    try {
      var bin = atob(window.BANK_B64);
      var arr = new Uint8Array(bin.length);
      for (var bi = 0; bi < bin.length; bi++) arr[bi] = bin.charCodeAt(bi);
      var ext = JSON.parse(decodeURIComponent(escape(
        Array.prototype.map.call(arr, function (b) { return String.fromCharCode(b); }).join("")
      )));
      if (ext && ext.length) QUESTIONS = QUESTIONS.concat(ext);
    } catch (e) { /* 外置题库损坏时忽略 */ }
  }

  var ALL = QUESTIONS.map(function (q, i) {
    q = clone(q);
    q._id = qid(q);
    q._i = i;
    return q;
  });
  var TYPE_ORDER = ["s", "m", "j", "p"];
  // 题型键：客观题为 s/m/j；主观题按 sub 细分为 "p:简答" / "p:论述"，便于分别开关
  function tkey(q) { return q.t === "p" ? "p:" + (q.sub === "论述" ? "论述" : "简答") : q.t; }
  var presentKeys = [];
  TYPE_ORDER.forEach(function (t) {
    if (t === "p") {
      ["p:简答", "p:论述"].forEach(function (k) { if (ALL.some(function (q) { return tkey(q) === k; })) presentKeys.push(k); });
    } else if (ALL.some(function (q) { return q.t === t; })) presentKeys.push(t);
  });
  var ENABLED = (META.types && META.types.length ? META.types.slice() : presentKeys.slice())
    .filter(function (k) { return presentKeys.indexOf(k) >= 0; });
  if (!ENABLED.length) ENABLED = presentKeys.slice();
  var QUIZ = META.quiz || {};
  var SUBJ_LABEL = { "简答": "简答", "论述": "论述" };

  function typeDef(t) { return TYPE_DEF[t] || TYPE_DEF[t.charAt(0)] || { mode: "single", name: "题目", short: "题", mark: "?" }; }
  function chapters() {
    var out = [], seen = {};
    ALL.forEach(function (q) { if (q.c && !seen[q.c]) { seen[q.c] = 1; out.push(q.c); } });
    return out;
  }

  /* ---------------- 存储 ---------------- */
  var DEFAULTS = {
    progress: {},          // id -> {ok, sel, t}
    wrong: {},             // id -> {sel, t, miss}
    stats: { answered: 0, correct: 0 },
    best: 0,               // 历史最高连对
    streak: 0,             // 当前连对
    toast: true,
    filter: { chapters: [], types: [], mode: "all" },
    shuffle: false,
    exam: null
  };
  var store = clone(DEFAULTS);
  try {
    var raw = localStorage.getItem(KEY);
    if (raw) {
      var s = JSON.parse(raw);
      if (s && typeof s === "object") for (var k in DEFAULTS) if (s[k] !== undefined) store[k] = s[k];
    }
  } catch (e) {}
  function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {} }

  /* ---------------- 运行时状态 ---------------- */
  var state = {
    tab: "practice",
    order: [],
    mode: "all",      // all | wrong
    idx: 0,
    sel: [],          // 已选字母
    answered: false,
    revealed: false,  // 主观题：是否展开要点
    self: {},         // 主观题：要点勾选状态
    examChoice: null
  };

  var view = $("#view");
  var tabsEl = $("#tabs");

  /* ---------------- 主题海报 ---------------- */
  function paintHero() {
    var title = META.title || "刷题";
    var kicker = (META.kicker || "题库练习").toUpperCase();
    var sub = META.subtitle || "";
    var t = title.length > 6 ? title.slice(0, 6) : title;
    var t2 = title.length > 6 ? title.slice(6) : "";
    $(".hero-kicker").textContent = kicker;
    $(".hero-title .main").innerHTML = esc(t) + (t2 ? "<br>" + esc(t2) : "");
    $(".hero-title .press").innerHTML = esc(t) + (t2 ? "<br>" + esc(t2) : "");
    $(".hero-sub").textContent = sub;
    document.title = title + " · 刷题";
    var svg = $(".hero .ink-svg");
    if (svg) {
      // 构成主义几何：红圆、黑斜条、红色楔形
      svg.innerHTML =
        '<svg viewBox="0 0 1000 260" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">' +
        '<defs>' +
        '<pattern id="sh" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(-24)">' +
        '<rect width="9" height="9" fill="none"/><rect width="3" height="9" fill="#D4291F"/></pattern>' +
        '</defs>' +
        '<rect x="0" y="0" width="1000" height="260" fill="#1B1816"/>' +
        '<circle cx="835" cy="112" r="128" fill="#D4291F"/>' +
        '<circle cx="835" cy="112" r="128" fill="none" stroke="#E9E0CC" stroke-width="3" stroke-dasharray="14 9"/>' +
        '<circle cx="852" cy="124" r="128" fill="none" stroke="#D4291F" stroke-width="5" opacity=".55"/>' +
        '<rect x="-70" y="-40" width="1500" height="62" fill="#E9E0CC" transform="rotate(-7 500 130)"/>' +
        '<rect x="-70" y="-40" width="1500" height="20" fill="#D4291F" transform="rotate(-7 500 130)" opacity=".9"/>' +
        '<polygon points="470,260 610,260 560,150" fill="#D4291F"/>' +
        '<polygon points="500,260 580,260 555,190" fill="#1B1816"/>' +
        '<rect x="0" y="238" width="1000" height="22" fill="url(#sh)" opacity=".9"/>' +
        '<rect x="742" y="0" width="12" height="260" fill="#E9E0CC" transform="rotate(12 748 130)"/>' +
        '</svg>';
    }
  }

  /* ---------------- 题库池 ---------------- */
  function isEnabled(q) {
    var k = (typeof q === "string") ? q : tkey(q);
    return ENABLED.indexOf(k) >= 0;
  }
  function matchFilter(q) {
    if (!isEnabled(q)) return false;
    var f = store.filter;
    if (f.chapters.length && f.chapters.indexOf(q.c) < 0) return false;
    if (f.types.length && f.types.indexOf(tkey(q)) < 0) return false;
    return true;
  }
  function pool(mode) {
    var src = ALL.filter(matchFilter);
    if (mode === "wrong") src = src.filter(function (q) { return !!store.wrong[q._id]; });
    if (store.shuffle) src = shuffle(src.slice());
    return src;
  }
  function wrongCount() {
    return ALL.filter(function (q) { return !!store.wrong[q._id] && matchFilter(q); }).length;
  }

  /* ---------------- 连对提示 ---------------- */
  function streakToast(n) {
    if (!store.toast) return;
    var old = $(".streak-toast");
    if (old) old.remove();
    var lines = {
      1: ["连对", "手感来了，保持住"],
      2: ["连对", "稳"],
      3: ["三连对", "势头正猛"],
      4: ["四连对", "别停"],
      5: ["五连对", "状态在线"],
      6: ["六连对", "一连到底"]
    };
    var pick = n >= 7 ? ["七连对+", "势不可挡 · 继续"] : lines[n] || ["连对", ""];
    var el = document.createElement("div");
    el.className = "streak-toast";
    el.setAttribute("role", "status");
    el.innerHTML = '<span class="n">' + n + '</span><span class="t">' + esc(pick[0]) +
      '<small>' + esc(pick[1] || "保持手感") + '</small></span>';
    document.body.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 2300);
  }
  function onCorrect() {
    store.streak = (store.streak || 0) + 1;
    if (store.streak > (store.best || 0)) store.best = store.streak;
    if (store.streak >= 2) streakToast(store.streak);
  }
  function onWrong() { store.streak = 0; }

  /* ---------------- 判分 ---------------- */
  function normAns(a) { return String(a || "").toUpperCase().split("").filter(function (c) { return /[A-Z]/.test(c); }).sort().join(""); }
  function gradeObj(q, sel) {
    var ok = normAns(sel.join("")) === normAns(q.a);
    store.stats.answered++;
    if (ok) { store.stats.correct++; onCorrect(); delete store.wrong[q._id]; }
    else { onWrong(); store.wrong[q._id] = { sel: sel.slice(), t: Date.now() }; }
    store.progress[q._id] = { ok: ok, sel: sel.slice(), t: Date.now() };
    save();
    return ok;
  }

  /* ---------------- 通用渲染片段 ---------------- */
  function typeLabel(q) {
    if (q.t === "p") return q.sub || "主观题";
    return typeDef(q.t).name;
  }

  /* ---------------- 练习 ---------------- */
  function practicePool() { return pool(state.mode); }

  function rebuildOrder() {
    state.order = practicePool().map(function (q) { return q._id; });
    if (state.idx >= state.order.length) state.idx = Math.max(0, state.order.length - 1);
  }

  function renderPractice() {
    if (!state.order.length) {
      rebuildOrder();
      state.idx = 0; resetQuestion();
    }
    // 章节/题型筛选变化时确保当前题仍在题池中
    if (state.order.length && !state.order.some(function (id) { var x = byId(id); return x && matchFilter(x); })) {
      state.order = []; state.idx = 0; resetQuestion(); rebuildOrder();
    }
    var total = state.order.length;
    if (!total) {
      view.innerHTML = '<div class="panel">' + (state.mode === "wrong"
        ? '<div class="empty"><span class="big">0</span>当前筛选下没有错题。<br><span class="small muted">去「全部题目」里做题，答错的会自动收进来。</span></div>'
        : '<div class="empty"><span class="big">?</span>当前筛选条件下没有题目，调整章节或题型。</div>') +
        '<div class="flexrow" style="justify-content:center;margin-top:16px">' +
        '<button class="btn" data-act="mode" data-v="all">切回全部题目</button>' +
        '<button class="btn" data-act="reset-filter">重置筛选</button></div></div>';
      return;
    }
    var q = byId(state.order[state.idx]);
    var prog = Math.round((state.idx + 1) / total * 100);
    var def = typeDef(q.t);
    var rec = store.progress[q._id];
    var wCount = wrongCount();

    var html = '<div class="controls">';
    html += '<div class="ctrl-row"><span class="ctrl-lab">章节</span>';
    html += chip("chapter", "", "全部", !store.filter.chapters.length);
    chapters().forEach(function (c) {
      html += chip("chapter", c, c, store.filter.chapters.indexOf(c) >= 0);
    });
    html += '</div><div class="ctrl-row"><span class="ctrl-lab">题型</span>';
    html += chip("type", "", "全部", !store.filter.types.length);
    ENABLED.forEach(function (t) {
      var n = ALL.filter(function (x) { return tkey(x) === t; }).length;
      html += chip("type", t, typeDef(t).short + " " + n, store.filter.types.indexOf(t) >= 0);
    });
    html += '</div><div class="ctrl-row"><span class="ctrl-lab">模式</span>';
    html += chip("mode", "all", "全部题目", state.mode === "all");
    html += '<button class="chip red' + (state.mode === "wrong" ? " on" : "") + '" data-act="mode" data-v="wrong"' +
      (wCount ? "" : " disabled") + '>错题重刷 ' + wCount + '</button>';
    html += '<button class="chip' + (store.shuffle ? " on" : "") + '" data-act="shuffle">随机顺序</button>';
    html += '<button class="chip spacer" data-act="reset-filter">重置筛选</button>';
    html += '</div></div>';

    html += '<div class="qcard">';
    html += '<div class="qcard-top">';
    html += '<span class="tag red">' + esc(typeLabel(q)) + '</span>';
    if (q.c && q.c !== typeLabel(q)) html += '<span class="tag">' + esc(q.c) + '</span>';
    if (state.mode === "wrong") html += '<span class="tag">错题重刷</span>';
    if (store.streak >= 2) html += '<span class="streak-pill">连对 ' + store.streak + '</span>';
    html += '<span class="qcount">' + pad(state.idx + 1) + ' / ' + pad(total) + '</span>';
    html += '</div>';
    html += '<div class="rule"><i style="width:' + prog + '%"></i></div>';
    html += '<div class="qbody">';
    html += '<div class="qtext"><span class="qn">' + pad(state.idx + 1) + '</span>' + esc(q.q) + '</div>';

    if (def.mode === "point") {
      html += renderPointQuestion(q, rec);
    } else {
      html += '<div class="opts">';
      q.o.forEach(function (o, i) {
        var k = letter(i), cls = "opt";
        if (state.answered) {
          cls += " locked";
          if (normAns(q.a).indexOf(k) >= 0) cls += " right";
          else if (state.sel.indexOf(k) >= 0) cls += " wrong";
        } else if (state.sel.indexOf(k) >= 0) cls += " sel";
        html += '<button class="' + cls + '" data-act="pick" data-k="' + k + '"' + (state.answered ? " disabled" : "") + '>' +
          '<span class="opt-k">' + k + '</span>' +
          '<span class="opt-t">' + esc(o) + '</span>' +
          (state.answered && normAns(q.a).indexOf(k) >= 0 ? '<span class="opt-mark">✓</span>' : "") +
          (state.answered && state.sel.indexOf(k) >= 0 && normAns(q.a).indexOf(k) < 0 ? '<span class="opt-mark">✕</span>' : "") +
          '</button>';
      });
      html += '</div>';
      if (state.answered) {
        var ok = rec && rec.ok;
        html += '<div class="verdict ' + (ok ? "ok" : "bad") + '">' +
          '<span class="vmark">' + (ok ? "✓" : "✕") + '</span><div>' +
          '<b>' + (ok ? "答对了" : "答错了") + '</b>' +
          '<span class="sub">正确答案 ' + esc(normAns(q.a).split("").join("、")) +
          (ok ? "" : "　·　你的答案 " + esc(state.sel.join("") || "未作答")) +
          (ok ? "　·　已从错题本移除" : "　·　已收入错题本") + '</span></div></div>';
      }
      if (def.mode === "multi" && !state.answered) {
        html += '<div class="qnav"><button class="btn primary" data-act="submit"' + (state.sel.length ? "" : " disabled") + '>提交答案（空格）</button></div>';
      }
    }
    html += '</div></div>';

    html += '<div class="qnav">';
    html += '<button class="btn" data-act="prev"' + (state.idx === 0 ? " disabled" : "") + '>← 上一题</button>';
    html += '<div class="flexrow">';
    if (q.t !== "p" && state.answered) {
      html += '<button class="btn dark" data-act="wrongjump">去错题本</button>';
    }
    html += '<button class="btn" data-act="next">下一题 →</button>';
    html += '</div></div>';
    html += '<div class="kbdhint">键盘：A B C D 选择　·　空格 提交多选　·　回车 下一题</div>';
    view.innerHTML = html;
  }

  function renderPointQuestion(q, rec) {
    var html = '';
    html += '<textarea class="answer" id="answerBox" placeholder="分点作答，直接在这里写……">' + esc(state.draft || "") + '</textarea>';
    html += '<div class="flexrow mt10">';
    html += '<button class="btn primary" data-act="reveal">' + (state.revealed ? "收起要点" : "对照要点") + '</button>';
    html += '<span class="small muted">主观题按要点自评：勾选你答到的点</span></div>';
    if (state.revealed) {
      html += '<div class="points"><div class="points-title">参考答案 · 采分点</div>';
      q.k.forEach(function (t, i) {
        var on = !!state.self[i];
        html += '<label class="point"><input type="checkbox" data-act="self" data-i="' + i + '"' + (on ? " checked" : "") + '><span>' + esc(t) + '</span></label>';
      });
      html += '</div>';
      var got = 0; q.k.forEach(function (_, i) { if (state.self[i]) got++; });
      if (q.pts) {
        var sc = Math.round(q.pts * got / q.k.length);
        html += '<div class="selfscore">自评得分：<b>' + sc + '</b> / ' + q.pts + ' 分　<span class="small muted">（答到 ' + got + ' / ' + q.k.length + ' 个要点）</span></div>';
        if (got < q.k.length) {
          html += '<div class="flexrow mt10"><button class="btn sm primary" data-act="point-save">记为未完全掌握（收入错题本）</button>' +
            '<button class="btn sm" data-act="point-clear">已掌握（移出错题本）</button></div>';
        }
        if (got === q.k.length) {
          html += '<div class="verdict ok" style="margin-top:12px"><span class="vmark">✓</span><div><b>要点全部答到</b><span class="sub">本题已从错题本移除</span></div></div>';
        }
        if (store.wrong[q._id]) {
          html += '<div class="verdict info" style="margin-top:10px"><span class="vmark">!</span><div><b>标记为待复习</b><span class="sub">点击"对照要点"重新作答；答全要点会自动移除</span></div></div>';
        }
      }
    }
    return html;
  }

  function byId(id) {
    for (var i = 0; i < ALL.length; i++) if (ALL[i]._id === id) return ALL[i];
    return null;
  }
  function pad(n) { return n < 10 ? "0" + n : String(n); }
  function chip(act, v, label, on) {
    return '<button class="chip' + (on ? " on" : "") + '" data-act="' + act + '" data-v="' + esc(v) + '">' + esc(label) + '</button>';
  }
  function resetQuestion() {
    state.sel = []; state.answered = false; state.revealed = false; state.self = {}; state.draft = "";
  }
  function pick(k) {
    var id = state.order[state.idx]; if (!id) return;
    var q = byId(id), def = typeDef(q.t);
    if (def.mode === "single") {
      state.sel = [k]; state.answered = true;
      var ok = gradeObj(q, state.sel);
      state.lastOk = ok;
      var y0 = window.scrollY; renderPractice(); window.scrollTo(0, y0);
    } else if (def.mode === "multi") {
      var i = state.sel.indexOf(k);
      if (i >= 0) state.sel.splice(i, 1); else state.sel.push(k);
      state.sel.sort();
      var y1 = window.scrollY; renderPractice(); window.scrollTo(0, y1);
    }
  }
  function submitCurrent() {
    var q = byId(state.order[state.idx]);
    if (!q || typeDef(q.t).mode !== "multi") return;
    if (!state.sel.length) return;
    state.answered = true;
    state.lastOk = gradeObj(q, state.sel);
    var y2 = window.scrollY; renderPractice(); window.scrollTo(0, y2);
  }
  function nextQuestion(step) {
    var q = byId(state.order[state.idx]);
    if (step > 0 && q && typeDef(q.t).mode === "multi" && !state.answered && state.sel.length) { submitCurrent(); return; }
    if (state.mode === "wrong") {
      var curId = state.order[state.idx];
      var curStillWrong = !!store.wrong[curId];
      // 以当前错题本为准重建顺序：保留原相对次序，新错题追加在后
      var newOrder = state.order.filter(function (id) { return !!store.wrong[id]; });
      Object.keys(store.wrong).forEach(function (id) {
        if (newOrder.indexOf(id) < 0) { var x = byId(id); if (x && matchFilter(x)) newOrder.push(id); }
      });
      state.order = newOrder;
      if (!state.order.length) { state.idx = 0; resetQuestion(); renderPractice(); return; }
      if (curStillWrong) {
        var pos = state.order.indexOf(curId);
        if (pos < 0) pos = Math.min(state.idx, state.order.length - 1);
        state.idx = Math.max(0, Math.min(state.order.length - 1, pos + step));
      } else {
        // 当前题已答对移出：重建后同一索引位就是它的下一题
        if (step < 0) state.idx = Math.max(0, state.idx - 1);
        state.idx = Math.max(0, Math.min(state.order.length - 1, state.idx));
      }
      resetQuestion(); renderPractice(); return;
    }
    var total = state.order.length;
    state.idx = (state.idx + step + total) % total;
    resetQuestion();
    renderPractice();
  }

  /* ---------------- 错题本 ---------------- */
  function renderWrong() {
    var ids = Object.keys(store.wrong).filter(function (id) { return !!byId(id); });
    ids.sort(function (a, b) { return store.wrong[b].t - store.wrong[a].t; });
    var html = '';
    if (!ids.length) {
      view.innerHTML = '<div class="empty"><span class="big">0</span>错题本是空的。<br><span class="small muted">去练习里做题，答错的题会自动收进来。</span></div>';
      return;
    }
    var objN = 0, ptN = 0;
    ids.forEach(function (id) { if (byId(id).t === "p") ptN++; else objN++; });
    html += '<div class="exam-head"><div><div class="lab">错题数</div><div class="big">' + ids.length + '</div></div>' +
      '<div><div class="lab">客观题</div><div class="big">' + objN + '</div></div>' +
      '<div><div class="lab">主观题</div><div class="big">' + ptN + '</div></div>' +
      '<div class="spacer"></div>' +
      '<button class="btn primary" data-act="start-wrong">开始重刷（' + ids.length + '）</button>' +
      '<button class="btn sm" data-act="wrong-clear">清空错题本</button></div>';

    ids.forEach(function (id) {
      var q = byId(id), w = store.wrong[id];
      html += '<div class="witem">';
      html += '<div class="wmeta">' + esc(typeLabel(q)) + ' · ' + esc(q.c || "未分章") + '</div>';
      html += '<div class="wq">' + esc(q.q) + '</div>';
      if (q.t === "p") {
        html += '<div class="wops">待复习 ' + ((q.k && q.k.length) || 0) + ' 个采分点' + (w.miss && w.miss.length ? '　·　上次漏掉 ' + w.miss.length + ' 个' : '') + '</div>';
      } else {
        html += '<div class="wa">正确：<span class="ok">' + esc(normAns(q.a).split("").join("、")) + '</span>　你的答案：<span class="ru">' + esc((w.sel || []).join("") || "未作答") + '</span></div>';
        html += '<div class="wops">' + q.o.map(function (o, i) { return letter(i) + ". " + esc(o); }).join("　") + '</div>';
      }
      html += '<div class="flexrow mt10"><button class="btn sm" data-act="wrong-rm" data-id="' + id + '">移出错题本</button>' +
        '<button class="btn sm primary" data-act="wrong-one" data-id="' + id + '">重刷此题</button></div>';
      html += '</div>';
    });
    view.innerHTML = html;
  }

  /* ---------------- 模拟卷 ---------------- */
  function quizCfg() {
    var c = { s: { n: 50, pts: 1 }, m: { n: 0, pts: 2 }, j: { n: 0, pts: 1 }, p: { short: 2, essay: 1, pts: 10, choice: true } };
    if (QUIZ.s) for (var k in c.s) if (QUIZ.s[k] !== undefined) c.s[k] = QUIZ.s[k];
    if (QUIZ.m) for (var k2 in c.m) if (QUIZ.m[k2] !== undefined) c.m[k2] = QUIZ.m[k2];
    if (QUIZ.j) for (var k3 in c.j) if (QUIZ.j[k3] !== undefined) c.j[k3] = QUIZ.j[k3];
    if (QUIZ.p) for (var k4 in c.p) if (QUIZ.p[k4] !== undefined) c.p[k4] = QUIZ.p[k4];
    return c;
  }
  function makeExam() {
    var cfg = quizCfg();
    var ex = { at: Date.now(), obj: [], short: [], essay: [], ans: {}, txt: {}, choice: null, submitted: false, self: {} };
    ["s", "m", "j"].forEach(function (t) {
      if (!isEnabled(t) || !cfg[t].n) return;
      shuffle(ALL.filter(function (q) { return q.t === t; })).slice(0, cfg[t].n).forEach(function (q) {
        ex.obj.push(q._id);
      });
    });
    if (isEnabled("p") || isEnabled("p:简答") || isEnabled("p:论述")) {
      var shorts = ALL.filter(function (q) { return q.t === "p" && q.sub !== "论述" && isEnabled(q); });
      var essays = ALL.filter(function (q) { return q.t === "p" && q.sub === "论述" && isEnabled(q); });
      ex.short = shuffle(shorts.slice()).slice(0, cfg.p.short || 0).map(function (q) { return q._id; });
      ex.essay = shuffle(essays.slice()).slice(0, cfg.p.essay || 0).map(function (q) { return q._id; });
    }
    store.exam = ex; save();
  }
  function examObjPts(t) { var c = quizCfg(); return (c[t] && c[t].pts) || 1; }
  function examPointPts(q) { return q.pts || (quizCfg().p.pts || 10); }
  function examScore(ex) {
    var objScore = 0, objRight = 0;
    ex.obj.forEach(function (id) {
      var q = byId(id); if (!q) return;
      if (normAns(ex.ans[id] || "") === normAns(q.a)) { objScore += examObjPts(q.t); objRight++; }
    });
    var subj = 0;
    ex.self = ex.self || {};
    function pointScore(id) {
      var q = byId(id); if (!q) return 0;
      var got = 0; (q.k || []).forEach(function (_, i) { if (ex.self[id + "_" + i]) got++; });
      return Math.round(examPointPts(q) * got / Math.max(1, (q.k || []).length));
    }
    ex.short.forEach(function (id) { subj += pointScore(id); });
    if (ex.choice) subj += pointScore(ex.choice);
    return { objScore: objScore, objRight: objRight, subj: subj, total: objScore + subj };
  }

  function renderExam() {
    var ex = store.exam;
    var cfg = quizCfg();
    if (!ex) {
      var objN = (cfg.s.n || 0) + (cfg.m.n || 0) + (cfg.j.n || 0);
      view.innerHTML = '<div class="empty"><span class="big">卷</span>还没有生成模拟卷。<br>' +
        '<span class="small muted">' + esc(quizSummary()) + '</span></div>' +
        '<div class="flexrow mt18" style="justify-content:center"><button class="btn primary" data-act="exam-make">生成一套模拟卷</button></div>';
      return;
    }
    var html = '<div class="exam-head">' +
      '<div><div class="lab">模拟卷</div><div class="big">' + new Date(ex.at).toLocaleString("zh-CN") + '</div></div>' +
      '<div><div class="lab">客观题</div><div class="big">' + ex.obj.length + '</div></div>' +
      '<div><div class="lab">主观题</div><div class="big">' + (ex.short.length + (ex.choice ? 1 : 0)) + '</div></div>' +
      '<div class="spacer"></div>';
    if (!ex.submitted) {
      html += '<button class="btn" data-act="exam-del">放弃本卷</button>' +
        '<button class="btn primary" data-act="exam-submit">交卷</button>';
    } else {
      html += '<button class="btn primary" data-act="exam-make">再生成一套</button>' +
        '<button class="btn" data-act="exam-del">清除本卷</button>';
    }
    html += '</div>';

    if (ex.submitted) {
      var sc = examScore(ex);
      html += '<div class="exam-score">' +
        '<div><div class="n">' + sc.objRight + ' / ' + ex.obj.length + '</div><div class="l">客观题答对</div></div>' +
        '<div><div class="n">' + sc.objScore + '</div><div class="l">客观题得分</div></div>' +
        '<div><div class="n">' + sc.subj + '</div><div class="l">主观题自评</div></div>' +
        '<div><div class="n red">' + sc.total + '</div><div class="l">本卷合计</div></div></div>' +
        '<div class="small muted">在下方主观题要点里勾选自己答到的点，分数会实时更新；答错的客观题已自动收入错题本。</div>';
    } else {
      html += '<div class="small muted">单选题保持选中状态即可，交卷时统一判分；主观题写在文本框里，交卷后对照要点自评。</div>';
    }

    // 客观题
    if (ex.obj.length) {
      html += '<div class="exam-sec"><h3>一、客观题</h3><div class="hint">' +
        examObjHint(cfg) + '</div>';
      ex.obj.forEach(function (id, n) {
        var q = byId(id); if (!q) return;
        var def = typeDef(q.t);
        var isMulti = def.mode === "multi";
        var my = ex.ans[id] || "";
        var chosen = my.split("");
        var ok = ex.submitted && normAns(my) === normAns(q.a);
        html += '<div class="exam-q"><div class="qtext small"><span class="qn">' + (n + 1) + '.</span>' + esc(q.q) +
          ' <span class="tag dim" style="border-color:var(--ink);opacity:.6;font-weight:700">' + esc(isMulti ? "多选" : (q.t === "j" ? "判断" : "单选")) + '</span></div>';
        html += '<div class="opts">';
        q.o.forEach(function (o, i) {
          var k = letter(i), cls = "opt";
          if (ex.submitted) {
            cls += " locked";
            if (normAns(q.a).indexOf(k) >= 0) cls += " right";
            else if (chosen.indexOf(k) >= 0) cls += " wrong";
          } else if (chosen.indexOf(k) >= 0) cls += " sel";
          html += '<button class="' + cls + '" data-act="exam-pick" data-id="' + id + '" data-k="' + k + '"' + (ex.submitted ? " disabled" : "") + '>' +
            '<span class="opt-k">' + k + '</span><span class="opt-t">' + esc(o) + '</span>' +
            (ex.submitted && normAns(q.a).indexOf(k) >= 0 ? '<span class="opt-mark">✓</span>' : "") +
            (ex.submitted && chosen.indexOf(k) >= 0 && normAns(q.a).indexOf(k) < 0 ? '<span class="opt-mark">✕</span>' : "") +
            '</button>';
        });
        html += '</div>';
        if (ex.submitted) {
          html += '<div class="verdict ' + (ok ? "ok" : "bad") + '" style="padding:8px 12px"><span class="vmark">' + (ok ? "✓" : "✕") + '</span><div>' +
            '<b>' + (ok ? "正确" : "错误") + '</b><span class="sub">正确答案 ' + esc(normAns(q.a).split("").join("、")) +
            '　·　你的答案 ' + esc(my.split("").join("") || "未作答") + '</span></div></div>';
        }
        html += '</div>';
      });
      html += '</div>';
    }

    // 简答
    if (ex.short.length) {
      html += '<div class="exam-sec"><h3>二、简答题</h3><div class="hint">每题 ' + esc(cfg.p.pts) + ' 分，分点作答</div>';
      ex.short.forEach(function (id, n) {
        var q = byId(id);
        html += '<div class="exam-q"><div class="qtext small"><span class="qn">' + (n + 1) + '.</span>' + esc(q.q) + '</div>';
        if (!ex.submitted) {
          html += '<textarea class="answer" data-act="exam-txt" data-id="' + id + '" placeholder="分点作答……">' + esc(ex.txt[id] || "") + '</textarea>';
        } else {
          if (ex.txt[id]) html += '<div class="small muted" style="white-space:pre-wrap;border-left:3px solid var(--ink);padding:4px 10px;margin-bottom:8px">' + esc(ex.txt[id]) + '</div>';
          html += '<div class="points"><div class="points-title">要点 · 自评</div>';
          (q.k || []).forEach(function (t, i) {
            html += '<label class="point"><input type="checkbox" data-act="exam-self" data-id="' + id + '" data-i="' + i + '"' + (ex.self[id + "_" + i] ? " checked" : "") + '><span>' + esc(t) + '</span></label>';
          });
          html += '</div>';
        }
        html += '</div>';
      });
      html += '</div>';
    }

    // 论述
    if (ex.essay.length) {
      html += '<div class="exam-sec"><h3>三、论述题</h3><div class="hint">' + (cfg.p.choice ? "任选一题作答，" : "共 " + ex.essay.length + " 题，") + '每题 ' + esc(cfg.p.pts) + ' 分</div>';
      ex.essay.forEach(function (id, n) {
        var q = byId(id);
        var picked = ex.choice === id;
        if (cfg.p.choice && !ex.submitted) {
          html += '<label class="choice-pick"><input type="radio" name="exchoice" data-act="exam-choice" data-id="' + id + '"' + (picked ? " checked" : "") + '> 选做第 ' + (n + 1) + ' 题</label>';
        }
        if (cfg.p.choice && ex.submitted && !picked) return;
        html += '<div class="exam-q"><div class="qtext small"><span class="qn">' + (n + 1) + '.</span>' + esc(q.q) + '</div>';
        if (!ex.submitted) {
          html += '<textarea class="answer" data-act="exam-txt" data-id="' + id + '" placeholder="' + (cfg.p.choice ? "先勾选上方「选做此题」，再在这里作答……" : "分点作答……") + '">' + esc(ex.txt[id] || "") + '</textarea>';
        } else {
          if (ex.txt[id]) html += '<div class="small muted" style="white-space:pre-wrap;border-left:3px solid var(--ink);padding:4px 10px;margin-bottom:8px">' + esc(ex.txt[id]) + '</div>';
          html += '<div class="points"><div class="points-title">要点 · 自评</div>';
          (q.k || []).forEach(function (t, i) {
            html += '<label class="point"><input type="checkbox" data-act="exam-self" data-id="' + id + '" data-i="' + i + '"' + (ex.self[id + "_" + i] ? " checked" : "") + '><span>' + esc(t) + '</span></label>';
          });
          html += '</div>';
        }
        html += '</div>';
      });
      html += '</div>';
    }
    view.innerHTML = html;
  }

  function examObjHint(cfg) {
    var parts = [];
    if (cfg.s.n) parts.push("单选 " + cfg.s.n + "×" + cfg.s.pts + "分");
    if (cfg.m.n) parts.push("多选 " + cfg.m.n + "×" + cfg.m.pts + "分");
    if (cfg.j.n) parts.push("判断 " + cfg.j.n + "×" + cfg.j.pts + "分");
    return parts.join("　·　");
  }
  function quizSummary() {
    var c = quizCfg(), parts = [];
    if (c.s.n) parts.push("单选 " + c.s.n + "×" + c.s.pts + "分");
    if (c.m.n) parts.push("多选 " + c.m.n + "×" + c.m.pts + "分");
    if (c.j.n) parts.push("判断 " + c.j.n + "×" + c.j.pts + "分");
    if (c.p.short) parts.push("简答 " + c.p.short + "×" + c.p.pts + "分");
    if (c.p.essay) parts.push("论述 " + c.p.essay + "选" + (c.p.choice ? 1 : c.p.essay) + "×" + c.p.pts + "分");
    return parts.join(" / ") || "未配置题型";
  }
  function examPick(id, k) {
    var ex = store.exam; if (!ex || ex.submitted) return;
    var q = byId(id), def = typeDef(q.t);
    if (def.mode === "multi") {
      var cur = (ex.ans[id] || "").split("");
      var i = cur.indexOf(k);
      if (i >= 0) cur.splice(i, 1); else cur.push(k);
      ex.ans[id] = cur.sort().join("");
    } else {
      ex.ans[id] = k;
    }
    save();
    var y = window.scrollY;
    renderExam();
    window.scrollTo(0, y);
  }
  function examSubmit() {
    var ex = store.exam; if (!ex) return;
    var left = ex.obj.filter(function (id) { return !ex.ans[id]; }).length;
    if (left && !confirm("还有 " + left + " 道客观题未作答，确定交卷？")) return;
    ex.submitted = true;
    ex.self = ex.self || {};
    // 答错的客观题收入错题本；已有记录不覆盖
    ex.obj.forEach(function (id) {
      var q = byId(id);
      var ok = normAns(ex.ans[id] || "") === normAns(q.a);
      store.stats.answered++;
      if (ok) { store.stats.correct++; } else if (!store.wrong[id]) { store.wrong[id] = { sel: (ex.ans[id] || "").split(""), t: Date.now() }; }
      store.progress[id] = { ok: ok, sel: (ex.ans[id] || "").split(""), t: Date.now() };
    });
    if (ex.choice && ex.txt[ex.choice] && (ex.txt[ex.choice] || "").trim().length < 4) { /* 允许 */ }
    save(); renderExam();
  }

  /* ---------------- 统计 ---------------- */
  function renderStats() {
    var st = store.stats || { answered: 0, correct: 0 };
    var rate = st.answered ? Math.round(st.correct / st.answered * 100) : 0;
    var done = Object.keys(store.progress || {}).length;
    var wrongN = Object.keys(store.wrong || {}).length;
    var html = '<div class="stats">' +
      '<div class="stat"><div class="n">' + st.answered + '</div><div class="l">累计作答</div></div>' +
      '<div class="stat"><div class="n">' + st.correct + '</div><div class="l">累计答对</div></div>' +
      '<div class="stat red"><div class="n">' + rate + '%</div><div class="l">正确率</div></div>' +
      '<div class="stat"><div class="n">' + (store.best || 0) + '</div><div class="l">最高连对</div></div>' +
      '<div class="stat"><div class="n">' + wrongN + '</div><div class="l">当前错题</div></div>' +
      '<div class="stat"><div class="n sm">' + done + ' / ' + ALL.length + '</div><div class="l">已练题数</div></div>' +
      '</div>';

    // 章节进度
    html += '<div class="sec-head"><h2>各章进度</h2><span class="rule-line"></span></div>';
    chapters().forEach(function (c) {
      var qs = ALL.filter(function (q) { return q.c === c; });
      var doneN = qs.filter(function (q) { return store.progress[q._id]; }).length;
      var okN = qs.filter(function (q) { return store.progress[q._id] && store.progress[q._id].ok; }).length;
      var pct = qs.length ? Math.round(doneN / qs.length * 100) : 0;
      html += '<div class="chap"><span class="name" title="' + esc(c) + '">' + esc(c) + '</span>' +
        '<span class="bar"><i style="width:' + pct + '%"></i></span>' +
        '<span class="num">' + okN + '/' + qs.length + '</span></div>';
    });

    html += '<div class="sec-head"><h2>设置</h2><span class="rule-line"></span></div>';
    html += '<div class="flexrow"><button class="chip' + (store.toast ? " on" : "") + '" data-act="toast-toggle">连对提示 ' + (store.toast ? "开" : "关") + '</button>' +
      '<span class="small muted">连对 2 题起会出现提示条</span></div>';
    html += '<div class="flexrow mt18"><button class="btn sm" data-act="stats-reset">清空全部记录</button>' +
      '<span class="small muted">含进度、错题、连对与模拟卷，清空后不可恢复</span></div>';
    view.innerHTML = html;
  }

  /* ---------------- 路由 ---------------- */
  function render() {
    $$(".tab", tabsEl).forEach(function (t) { t.classList.toggle("on", t.dataset.tab === state.tab); });
    if (state.tab === "practice") renderPractice();
    else if (state.tab === "exam") renderExam();
    else if (state.tab === "wrong") renderWrong();
    else renderStats();
  }
  function switchTab(tab) {
    state.tab = tab;
    render();
  }

  /* ---------------- 事件委托 ---------------- */
  $$(".tab", tabsEl).forEach(function (t) {
    t.addEventListener("click", function () { switchTab(t.dataset.tab); });
  });

  view.addEventListener("click", function (e) {
    var el = e.target.closest ? e.target.closest("[data-act]") : null;
    if (!el || el.disabled) return;
    var act = el.dataset.act, v = el.dataset.v;
    var q = state.order[state.idx] ? byId(state.order[state.idx]) : null;

    switch (act) {
      case "chapter":
        store.filter.chapters = v ? [v] : [];
        state.order = []; state.idx = 0; resetQuestion(); save(); renderPractice(); break;
      case "type":
        store.filter.types = v ? [v] : [];
        state.order = []; state.idx = 0; resetQuestion(); save(); renderPractice(); break;
      case "mode":
        state.mode = v;
        state.order = []; state.idx = 0; resetQuestion(); renderPractice(); break;
      case "shuffle":
        store.shuffle = !store.shuffle; state.order = []; resetQuestion(); save(); renderPractice(); break;
      case "reset-filter":
        store.filter = { chapters: [], types: [], mode: "all" }; store.shuffle = false;
        state.mode = "all"; state.order = []; state.idx = 0; resetQuestion(); save(); renderPractice(); break;
      case "pick": pick(el.dataset.k); break;
      case "submit": submitCurrent(); break;
      case "prev":
        if (state.mode === "wrong") { nextQuestion(-1); break; }
        if (state.idx > 0) { state.idx--; resetQuestion(); renderPractice(); }
        break;
      case "next": nextQuestion(1); break;
      case "wrongjump": switchTab("wrong"); break;
      case "reveal": state.revealed = !state.revealed; renderPractice(); break;
      case "point-save":
        if (q) {
          store.wrong[q._id] = { sel: [], t: Date.now() };
          store.progress[q._id] = { ok: false, sel: [], t: Date.now() };
          save(); renderPractice();
        }
        break;
      case "point-clear":
        if (q) {
          delete store.wrong[q._id];
          store.progress[q._id] = { ok: true, sel: [], t: Date.now() };
          save(); renderPractice();
        }
        break;
      case "start-wrong":
        state.mode = "wrong"; state.order = []; state.idx = 0; resetQuestion();
        state.tab = "practice"; render(); break;
      case "wrong-clear":
        if (confirm("清空全部错题记录？")) { store.wrong = {}; save(); renderWrong(); }
        break;
      case "wrong-rm":
        delete store.wrong[el.dataset.id]; save(); renderWrong(); break;
      case "wrong-one":
        state.mode = "wrong"; state.order = [el.dataset.id]; state.idx = 0; resetQuestion();
        state.tab = "practice"; render(); break;
      case "exam-make": makeExam(); renderExam(); break;
      case "exam-del":
        if (confirm("放弃并清除当前模拟卷？")) { store.exam = null; save(); renderExam(); }
        break;
      case "exam-submit": examSubmit(); break;
      case "exam-pick": examPick(el.dataset.id, el.dataset.k); break;
      case "exam-choice":
        var ex0 = store.exam; ex0.choice = el.dataset.id; save();
        var yChoice = window.scrollY; renderExam(); window.scrollTo(0, yChoice); break;
      case "toast-toggle": store.toast = !store.toast; save(); renderStats(); break;
      case "stats-reset":
        if (confirm("确定清空全部记录？该操作不可恢复。")) {
          store.progress = {}; store.wrong = {}; store.stats = { answered: 0, correct: 0 };
          store.streak = 0; store.best = 0; store.exam = null; save(); renderStats();
        }
        break;
    }
  });

  view.addEventListener("input", function (e) {
    var el = e.target;
    if (!el.dataset) return;
    if (el.id === "answerBox") state.draft = el.value;
    else if (el.dataset.act === "exam-txt") {
      var ex = store.exam; if (ex) { ex.txt[el.dataset.id] = el.value; save(); }
    }
  });

  view.addEventListener("change", function (e) {
    var el = e.target;
    if (!el.dataset) return;
    if (el.dataset.act === "self") {
      state.self[el.dataset.i] = el.checked;
      var q = state.order[state.idx] ? byId(state.order[state.idx]) : null;
      if (q) {
        var got = 0, miss = [];
        q.k.forEach(function (_, i) { if (state.self[i]) got++; else miss.push(i); });
        if (got === q.k.length) {
          delete store.wrong[q._id];
          store.progress[q._id] = { ok: true, sel: [], t: Date.now() };
          save();
        } else if (store.wrong[q._id]) {
          store.wrong[q._id].miss = miss; store.wrong[q._id].t = Date.now(); save();
        }
      }
      // 保持滚动位置，避免重渲染跳动
      var y = window.scrollY;
      renderPractice();
      window.scrollTo(0, y);
    } else if (el.dataset.act === "exam-self") {
      var ex = store.exam; if (!ex) return;
      ex.self[el.dataset.id + "_" + el.dataset.i] = el.checked; save();
      var y2 = window.scrollY; renderExam(); window.scrollTo(0, y2);
    }
  });

  // 键盘
  document.addEventListener("keydown", function (e) {
    if (state.tab !== "practice") return;
    var tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") return;
    var k = e.key.toUpperCase();
    if (["A", "B", "C", "D"].indexOf(k) >= 0) {
      var q = state.order[state.idx] ? byId(state.order[state.idx]) : null;
      if (!q || typeDef(q.t).mode === "point" || state.answered) return;
      if (q.o.length > k.charCodeAt(0) - 65) { e.preventDefault(); pick(k); }
    } else if (e.key === " ") {
      e.preventDefault(); submitCurrent();
    } else if (e.key === "Enter") {
      e.preventDefault(); nextQuestion(1);
    }
  });

  /* ---------------- 启动 ---------------- */
  paintHero();
  if (ENABLED.indexOf("m") < 0) { /* 未启用多选时，回车直接跳下一题逻辑仍成立 */ }
  render();
})();
