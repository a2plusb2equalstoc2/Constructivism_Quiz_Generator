/* ==========================================================================
   构成主义刷题 · 生成器逻辑
   · 导入 .md / .txt / .docx（docx 用内置 ZIP 解析，无外部依赖）
   · 题型与卷面配置、预览编辑、模板 JSON、导出单文件 HTML / 文件夹
   ========================================================================== */
(function () {
  "use strict";

  var P = window.STGParser;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function uid() { return Math.random().toString(36).slice(2, 9); }

  var LS_KEY = "stg_gen_v1";
  var TYPE_DEFS = [
    { key: "s", label: "单项选择题", mark: "S", kind: "obj", n: 50, pts: 1, def: true },
    { key: "m", label: "多项选择题", mark: "M", kind: "obj", n: 0, pts: 2, def: true },
    { key: "j", label: "判断题", mark: "J", kind: "obj", n: 0, pts: 1, def: true },
    { key: "p:简答", label: "简答题", mark: "P", kind: "sub", n: 2, pts: 10, def: true },
    { key: "p:论述", label: "论述题", mark: "P", kind: "sub", n: 1, pts: 30, def: true, choice: true }
  ];
  function qKey(q) { return q.t === "p" ? "p:" + (q.sub === "论述" ? "论述" : "简答") : q.t; }

  /* ---------------- 状态 ---------------- */
  var S = {
    meta: { title: "近现代史纲要", kicker: "题库练习", subtitle: "", slug: "shigang" },
    questions: [],          // {t,c,q,o,a,k,pts,sub,_id}
    warns: [],
    importLog: [],          // [{name, count}]
    types: {},              // key -> {enabled, n, pts, choice}
    chapters: {},           // chapter -> bool(enabled)
    open: {},               // 预览编辑：展开的题目 id
    search: "",
    tab: "import",
    draftText: ""
  };

  function defaultTypes() {
    var t = {};
    TYPE_DEFS.forEach(function (d) {
      t[d.key] = { enabled: d.def, n: d.n, pts: d.pts, choice: !!d.choice };
    });
    return t;
  }
  S.types = defaultTypes();

  function uniqQuestions(list) {
    var seen = {}, out = [];
    list.forEach(function (q) {
      var k = P.dedupeKey(q);
      if (seen[k]) return; seen[k] = 1; out.push(q);
    });
    return out;
  }
  function assignIds() {
    S.questions.forEach(function (q) { if (!q._id) q._id = uid(); });
  }
  function chapterList() {
    var out = [];
    S.questions.forEach(function (q) { if (out.indexOf(q.c) < 0) out.push(q.c); });
    return out;
  }
  function ensureChapterFlags() {
    chapterList().forEach(function (c) { if (S.chapters[c] === undefined) S.chapters[c] = true; });
  }
  function activeQuestions() {
    return S.questions.filter(function (q) {
      if (S.chapters[q.c] === false) return false;
      var k = qKey(q);
      return S.types[k] && S.types[k].enabled;
    });
  }

  /* ---------------- 持久化 ---------------- */
  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify({ meta: S.meta, questions: S.questions, types: S.types, chapters: S.chapters })); }
    catch (e) {}
  }
  function load() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (d.meta) S.meta = d.meta;
      if (d.questions) S.questions = d.questions;
      if (d.types) S.types = d.types;
      if (d.chapters) S.chapters = d.chapters;
      ensureTypes();
      assignIds(); ensureChapterFlags();
    } catch (e) {}
  }
  function ensureTypes() {
    var base = defaultTypes();
    Object.keys(base).forEach(function (k) { if (!S.types[k]) S.types[k] = base[k]; });
  }

  /* ---------------- 导入：docx 纯 JS 解压 ---------------- */
  function readU16(b, o) { return b[o] | (b[o + 1] << 8); }
  function readU32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

  function inflateRaw(data) {
    // 使用浏览器原生 DecompressionStream（支持 deflate-raw）
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer();
  }

  // 读取 zip 中央目录，返回 { name: {method, csize, lho} }
  function zipEntries(buf) {
    var b = new Uint8Array(buf), eocd = -1;
    for (var i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (readU32(b, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("不是有效的 .docx（缺少 ZIP 目录）");
    var count = readU16(b, eocd + 10), off = readU32(b, eocd + 16);
    var out = {}, p = off;
    for (var n = 0; n < count; n++) {
      if (readU32(b, p) !== 0x02014b50) break;
      var method = readU16(b, p + 10), csize = readU32(b, p + 20);
      var nlen = readU16(b, p + 28), xlen = readU16(b, p + 30), clen = readU16(b, p + 32);
      var lho = readU32(b, p + 42);
      var name = new TextDecoder("utf-8").decode(b.subarray(p + 46, p + 46 + nlen));
      out[name] = { method: method, csize: csize, lho: lho };
      p += 46 + nlen + xlen + clen;
    }
    return { b: b, entries: out };
  }

  async function zipRead(buf, name) {
    var z = zipEntries(buf), e = z.entries[name];
    if (!e) return null;
    var b = z.b;
    var lnl = readU16(b, e.lho + 26), lxl = readU16(b, e.lho + 28);
    var start = e.lho + 30 + lnl + lxl;
    var data = b.subarray(start, start + e.csize);
    if (e.method === 0) return new TextDecoder("utf-8").decode(data);
    if (e.method === 8) {
      var ab = await inflateRaw(data);
      return new TextDecoder("utf-8").decode(ab);
    }
    throw new Error("不支持的压缩方式");
  }

  // 把 docx 的 document.xml 转为纯文本：段落 → 换行；表格单元格 → 制表符连接
  function docxXmlToText(xml) {
    var doc = new DOMParser().parseFromString(xml, "application/xml");
    var W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    var body = doc.getElementsByTagNameNS(W, "body")[0];
    if (!body) return "";
    var lines = [];
    function paraText(p) {
      var s = "";
      var walk = function (n) {
        for (var c = n.firstChild; c; c = c.nextSibling) {
          if (c.nodeType !== 1) continue;
          var ln = c.localName;
          if (ln === "t") s += c.textContent;
          else if (ln === "tab") s += "\t";
          else if (ln === "br") s += "\n";
          else if (ln === "pPr") continue;
          else walk(c);
        }
      };
      walk(p);
      return s;
    }
    function walkBody(node) {
      for (var c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        if (c.localName === "p") lines.push(paraText(c));
        else if (c.localName === "tbl") {
          var rows = c.getElementsByTagNameNS(W, "tr");
          for (var r = 0; r < rows.length; r++) {
            var cells = rows[r].getElementsByTagNameNS(W, "tc"), arr = [];
            for (var k = 0; k < cells.length; k++) {
              var ps = cells[k].getElementsByTagNameNS(W, "p"), t = [];
              for (var j = 0; j < ps.length; j++) t.push(paraText(ps[j]));
              arr.push(t.join("\n"));
            }
            lines.push(arr.join("\t"));
          }
        } else if (c.localName === "sdt" || c.localName === "sdtContent" || c.localName === "customXml") walkBody(c);
      }
    }
    walkBody(body);
    return lines.join("\n");
  }

  async function docxToText(buf) {
    var xml = await zipRead(buf, "word/document.xml");
    if (!xml) throw new Error("docx 中缺少 word/document.xml");
    return docxXmlToText(xml);
  }

  /* ---------------- 导入流程 ---------------- */
  async function importFiles(files) {
    var msgs = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var name = f.name || "未命名";
      var lower = name.toLowerCase();
      try {
        var text;
        if (/\.docx$/.test(lower)) text = await docxToText(await f.arrayBuffer());
        else if (/\.(md|txt|markdown)$/.test(lower)) text = await f.text();
        else { msgs.push({ name: name, err: "仅支持 .md / .txt / .docx" }); continue; }
        var res = P.parseText(text, {});
        S.questions = S.questions.concat(res.qs);
        S.warns = S.warns.concat(res.warns.map(function (w) { return name + "：" + w; }));
        S.importLog.push({ name: name, count: res.qs.length });
        msgs.push({ name: name, count: res.qs.length });
      } catch (e) {
        msgs.push({ name: name, err: e.message || String(e) });
      }
    }
    S.questions = uniqQuestions(S.questions);
    assignIds(); ensureChapterFlags(); ensureTypes(); save();
    return msgs;
  }

  function importText(text, label) {
    var res = P.parseText(text, {});
    S.questions = uniqQuestions(S.questions.concat(res.qs));
    S.warns = S.warns.concat(res.warns.map(function (w) { return (label || "粘贴") + "：" + w; }));
    S.importLog.push({ name: label || "粘贴文本", count: res.qs.length });
    assignIds(); ensureChapterFlags(); ensureTypes(); save();
    return res.qs.length;
  }

  /* ---------------- 视图 ---------------- */
  var view = $("#gview");
  function setTab(t) {
    S.tab = t;
    $$(".gtab").forEach(function (b) { b.classList.toggle("on", b.dataset.tab === t); });
    render();
  }
  function render() {
    if (S.tab === "import") renderImport();
    else if (S.tab === "config") renderConfig();
    else if (S.tab === "edit") renderEdit();
    else if (S.tab === "export") renderExport();
    else renderFormat();
  }

  function toast(msg, ok) {
    var t = document.createElement("div");
    t.className = "gtoast";
    t.style.background = ok === false ? "var(--red)" : "var(--ink)";
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2200);
  }
  function status(id, msg, kind) {
    var el = $("#" + id);
    if (!el) return;
    el.className = "status show " + (kind || "");
    el.textContent = msg;
  }

  /* ----- 1. 题库导入 ----- */
  function renderImport() {
    var counts = { s: 0, m: 0, j: 0, p: 0 };
    S.questions.forEach(function (q) { counts[q.t] = (counts[q.t] || 0) + 1; });
    var html = '<div class="blk"><div class="blk-h"><span class="num">01</span>题库导入</div><div class="blk-b">';
    html += '<label class="drop" id="drop"><input type="file" id="fileIn" multiple accept=".md,.markdown,.txt,.docx">' +
      '<span class="big">+</span><p>拖入 .md / .docx / .txt 题库文件，或点击选择</p>' +
      '<small>可一次选择多个文件，同一题（题型+题干相同）自动去重</small></label>';
    html += '<div id="importStatus" class="status"></div>';
    html += '<div class="fld mt10"><label>或直接粘贴题库文本</label>' +
      '<textarea id="pasteBox" placeholder="把按格式书写的题库文本粘贴到这里（格式见「格式说明」）">' + esc(S.draftText) + '</textarea></div>';
    html += '<div class="row"><button class="btn primary" id="btnParsePaste">解析导入</button>' +
      '<button class="btn" id="btnClearAll">清空题库</button></div>';
    html += '</div></div>';

    html += '<div class="blk"><div class="blk-h"><span class="num">02</span>当前题库概览</div><div class="blk-b">';
    html += '<div class="sum"><div><div class="n">' + S.questions.length + '</div><div class="l">题目总数</div></div>' +
      '<div><div class="n">' + counts.s + '</div><div class="l">单选</div></div>' +
      '<div><div class="n">' + counts.m + '</div><div class="l">多选</div></div>' +
      '<div><div class="n">' + counts.j + '</div><div class="l">判断</div></div>' +
      '<div><div class="n red">' + counts.p + '</div><div class="l">主观</div></div>' +
      '<div><div class="n">' + chapterList().length + '</div><div class="l">章节</div></div></div>';
    if (S.importLog.length) {
      html += '<div class="filelist" style="margin-top:12px">' + S.importLog.map(function (x) {
        return esc(x.name) + '  →  ' + x.count + ' 题';
      }).join("\n") + '</div>';
    }
    if (S.warns.length) {
      html += '<div class="warns" style="margin-top:12px"><b>解析提示（' + S.warns.length + '）</b><ul style="margin:0;padding-left:18px">' +
        S.warns.slice(0, 40).map(function (w) { return '<li>' + esc(w) + '</li>'; }).join("") + '</ul></div>';
    }
    html += '</div></div>';

    html += '<div class="blk"><div class="blk-h"><span class="num">03</span>模板</div><div class="blk-b">';
    html += '<div class="row"><button class="btn" id="btnLoadTpl">载入模板 JSON</button>' +
      '<span class="small muted">模板保存了题库、题型与卷面配置，可跨设备复用</span></div>';
    html += '<input type="file" id="tplIn" accept=".json,application/json" style="display:none">';
    html += '</div></div>';
    view.innerHTML = html;

    bindDrop();
    $("#btnParsePaste").onclick = function () {
      var t = $("#pasteBox").value;
      if (!t.trim()) { toast("文本框是空的", false); return; }
      var n = importText(t, "粘贴文本");
      S.draftText = "";
      toast("已解析 " + n + " 题");
      renderImport();
    };
    $("#pasteBox").oninput = function (e) { S.draftText = e.target.value; };
    $("#btnClearAll").onclick = function () {
      if (!confirm("清空当前题库？（题型与卷面配置保留）")) return;
      S.questions = []; S.warns = []; S.importLog = []; S.chapters = {}; save(); renderImport();
    };
    $("#btnLoadTpl").onclick = function () { $("#tplIn").click(); };
    $("#tplIn").onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      f.text().then(function (t) {
        var d = JSON.parse(t);
        if (d.meta) S.meta = d.meta;
        if (d.questions) S.questions = d.questions;
        if (d.types) S.types = d.types;
        if (d.chapters) S.chapters = d.chapters;
        ensureTypes(); assignIds(); ensureChapterFlags(); save();
        toast("模板已载入");
        renderImport();
      }).catch(function (err) { toast("模板解析失败：" + err.message, false); });
    };
  }

  function bindDrop() {
    var drop = $("#drop"), input = $("#fileIn");
    if (!drop || !input) return;
    input.onchange = function () { handleFiles(input.files); input.value = ""; };
    ["dragenter", "dragover"].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("over"); });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("over"); });
    });
    drop.addEventListener("drop", function (e) { handleFiles(e.dataTransfer.files); });
  }

  function handleFiles(files) {
    if (!files || !files.length) return;
    status("importStatus", "正在解析 " + files.length + " 个文件……", "");
    importFiles(files).then(function (msgs) {
      var bad = msgs.filter(function (m) { return m.err; });
      var txt = msgs.map(function (m) { return m.err ? "✕ " + m.name + "：" + m.err : "✓ " + m.name + "  →  " + m.count + " 题"; }).join("\n");
      renderImport();
      status("importStatus", txt, bad.length ? "err" : "ok");
    });
  }

  /* ----- 2. 题型与卷面 ----- */
  function renderConfig() {
    var all = S.questions;
    var html = '<div class="blk"><div class="blk-h"><span class="num">01</span>题型开关与卷面配置</div><div class="blk-b">';
    html += '<p class="small muted" style="margin:0 0 12px">关闭的题型不会出现在刷题程序的练习与模拟卷中；「题量」与「分值」只影响模拟卷。</p>';

    TYPE_DEFS.forEach(function (d) {
      var cfg = S.types[d.key] || { enabled: false, n: 0, pts: 1 };
      var n = all.filter(function (q) { return qKey(q) === d.key; }).length;
      var isSub = d.kind === "sub";
      html += '<div class="tcard' + (cfg.enabled ? "" : " off") + '">';
      html += '<div class="th"><span class="nm">' + esc(d.label) + '</span>' +
        '<span class="cnt">' + n + ' 题</span><span class="spacer"></span>' +
        '<label class="chk"><input type="checkbox" data-type="' + d.key + '" data-f="enabled"' + (cfg.enabled ? " checked" : "") + '>启用</label></div>';
      html += '<div class="cfg">' +
        '<label>模拟卷题量 <input type="number" min="0" max="999" value="' + cfg.n + '" data-type="' + d.key + '" data-f="n"' + (cfg.enabled ? "" : " disabled") + '></label>' +
        '<label>每题分值 <input type="number" min="0" max="999" value="' + cfg.pts + '" data-type="' + d.key + '" data-f="pts"' + (cfg.enabled ? "" : " disabled") + '></label>';
      if (d.key === "p:论述") {
        html += '<label class="chk" style="font-size:12.5px"><input type="checkbox" data-type="' + d.key + '" data-f="choice"' + (cfg.choice ? " checked" : "") + '>论述题任选一题（选做）</label>';
      }
      html += '</div></div>';
    });
    html += '</div></div>';

    html += '<div class="blk"><div class="blk-h"><span class="num">02</span>纳入的章节</div><div class="blk-b">';
    html += '<div class="row" style="margin-bottom:10px"><button class="btn sm" id="chapAll">全选</button><button class="btn sm" id="chapNone">全不选</button></div>';
    chapterList().forEach(function (c) {
      var n = all.filter(function (q) { return q.c === c; }).length;
      var on = S.chapters[c] !== false;
      html += '<label class="chk"><input type="checkbox" data-chap="' + esc(c) + '"' + (on ? " checked" : "") + '>' + esc(c) + ' <span class="muted small">（' + n + ' 题）</span></label>';
    });
    if (!chapterList().length) html += '<div class="empty">题库为空，请先导入</div>';
    html += '</div></div>';

    html += '<div class="blk"><div class="blk-h"><span class="num">03</span>程序外观与存储</div><div class="blk-b">';
    html += '<div class="inline-lab"><span class="k">程序标题</span><input type="text" class="inp" id="mTitle" value="' + esc(S.meta.title) + '"></div>';
    html += '<div class="inline-lab"><span class="k">眉标</span><input type="text" class="inp" id="mKicker" value="' + esc(S.meta.kicker) + '"></div>';
    html += '<div class="inline-lab"><span class="k">副标题</span><input type="text" class="inp" id="mSub" value="' + esc(S.meta.subtitle) + '"></div>';
    html += '<div class="inline-lab"><span class="k">存储标识</span><input type="text" class="inp" id="mSlug" value="' + esc(S.meta.slug) + '"></div>';
    html += '<div class="small muted">存储标识用于区分浏览器里不同程序的进度，只能用字母、数字、下划线。</div>';
    html += '</div></div>';
    view.innerHTML = html;

    $$("[data-type]").forEach(function (el) {
      el.onchange = el.oninput = function () {
        var k = el.dataset.type, f = el.dataset.f, c = S.types[k];
        if (f === "enabled") c.enabled = el.checked;
        else if (f === "choice") c.choice = el.checked;
        else c[f] = Math.max(0, parseInt(el.value, 10) || 0);
        save();
        if (f === "enabled") renderConfig();
      };
    });
    $$("[data-chap]").forEach(function (el) {
      el.onchange = function () { S.chapters[el.dataset.chap] = el.checked; save(); renderConfig(); };
    });
    $("#chapAll").onclick = function () { chapterList().forEach(function (c) { S.chapters[c] = true; }); save(); renderConfig(); };
    $("#chapNone").onclick = function () { chapterList().forEach(function (c) { S.chapters[c] = false; }); save(); renderConfig(); };
    var bindMeta = function (id, key) {
      $("#" + id).oninput = function (e) {
        var v = e.target.value;
        if (key === "slug") v = v.replace(/[^A-Za-z0-9_]/g, "");
        S.meta[key] = v; save();
      };
    };
    bindMeta("mTitle", "title"); bindMeta("mKicker", "kicker"); bindMeta("mSub", "subtitle"); bindMeta("mSlug", "slug");
  }

  /* ----- 3. 预览编辑 ----- */
  function renderEdit() {
    var list = S.questions.map(function (q, i) { return { q: q, i: i }; });
    var kw = S.search.trim();
    if (kw) list = list.filter(function (x) { return (x.q.q + " " + (x.q.o || []).join(" ") + " " + (x.q.k || []).join(" ")).indexOf(kw) >= 0; });

    var html = '<div class="blk"><div class="blk-h"><span class="num">01</span>预览编辑<span class="spacer"></span><span class="small">共 ' + S.questions.length + ' 题，显示 ' + list.length + '</span></div><div class="blk-b">';
    html += '<div class="row" style="margin-bottom:12px"><input class="inp" id="searchBox" placeholder="搜索题干、选项或采分点" value="' + esc(S.search) + '" style="flex:1;min-width:200px">' +
      '<button class="btn sm" id="btnAddQ">+ 新增一题</button></div>';
    if (!S.questions.length) {
      html += '<div class="empty"><span class="big">0</span>还没有题目。先去「题库导入」导入文件。</div>';
    } else {
      html += '<div class="plist">';
      list.forEach(function (x) {
        var q = x.q, open = !!S.open[q._id];
        var label = q.t === "p" ? (q.sub || "主观题") : ({ s: "单选", m: "多选", j: "判断" })[q.t];
        html += '<div class="pitem' + (open ? " open" : "") + '" data-id="' + q._id + '">';
        html += '<div class="ph"><span class="pi">' + pad(x.i + 1) + '</span><div class="pb">';
        html += '<div class="pq">' + esc(q.q) + '</div>';
        html += '<div class="po"><span class="tag dim" style="border:1.5px solid var(--ink);padding:0 6px;font-size:11px;font-weight:900;margin-right:6px">' + esc(label) + '</span>' + esc(q.c || "") + '</div>';
        if (q.t === "p") html += '<div class="pa">采分点 ' + ((q.k || []).length) + ' 个 · ' + (q.pts || "") + ' 分</div>';
        else html += '<div class="pa">答案 <b>' + esc(q.a || "?") + '</b>　' + esc((q.o || []).map(function (o, j) { return String.fromCharCode(65 + j) + "." + o; }).join("　")) + '</div>';
        html += '</div><div class="ptools"><button class="btn ghost sm" data-act="toggle">' + (open ? "收起" : "编辑") + '</button>' +
          '<button class="btn ghost sm" data-act="del">删除</button></div></div>';
        if (open) html += editorFor(q);
        html += '</div>';
      });
      html += '</div>';
    }
    html += '</div></div>';
    view.innerHTML = html;

    $("#searchBox").oninput = function (e) { S.search = e.target.value; renderEdit(); $("#searchBox").focus(); };
    $("#btnAddQ").onclick = function () {
      var nq = { _id: uid(), t: "s", c: chapterList()[0] || "未分章", q: "新题目", o: ["选项A", "选项B", "选项C", "选项D"], a: "A" };
      S.questions.push(nq); S.open[nq._id] = true; ensureChapterFlags(); save(); renderEdit();
    };
    $$(".pitem").forEach(function (el) {
      var id = el.dataset.id;
      el.querySelector('[data-act="toggle"]').onclick = function () { S.open[id] = !S.open[id]; renderEdit(); };
      el.querySelector('[data-act="del"]').onclick = function () {
        if (!confirm("删除这道题？")) return;
        S.questions = S.questions.filter(function (q) { return q._id !== id; }); save(); renderEdit();
      };
    });
    $$("[data-edit]").forEach(function (el) {
      el.oninput = el.onchange = function () { applyEdit(el); };
    });
  }

  function pad(n) { return n < 10 ? "0" + n : String(n); }

  function editorFor(q) {
    var id = q._id, html = '<div class="edit"><div class="grid">';
    html += '<div class="fld full"><label>题型</label><select class="inp sm" data-edit="t" data-id="' + id + '">' +
      [["s", "单选"], ["m", "多选"], ["j", "判断"], ["p", "主观"]].map(function (x) {
        return '<option value="' + x[0] + '"' + (q.t === x[0] ? " selected" : "") + '>' + x[1] + '</option>';
      }).join("") + '</select></div>';
    html += '<div class="fld"><label>章节</label><input class="inp sm" data-edit="c" data-id="' + id + '" value="' + esc(q.c) + '"></div>';
    if (q.t === "p") {
      html += '<div class="fld"><label>子类</label><select class="inp sm" data-edit="sub" data-id="' + id + '">' +
        ["简答", "论述"].map(function (s) { return '<option' + ((q.sub || "简答") === s ? " selected" : "") + '>' + s + '</option>'; }).join("") + '</select></div>';
      html += '<div class="fld"><label>分值</label><input class="inp sm" type="number" data-edit="pts" data-id="' + id + '" value="' + (q.pts || 10) + '"></div>';
    }
    html += '<div class="fld full"><label>题干</label><textarea class="sm" data-edit="q" data-id="' + id + '">' + esc(q.q) + '</textarea></div>';
    if (q.t !== "p") {
      (q.o || []).forEach(function (o, i) {
        html += '<div class="fld full"><label>选项 ' + String.fromCharCode(65 + i) + '</label><input class="inp sm" data-edit="o" data-i="' + i + '" data-id="' + id + '" value="' + esc(o) + '"></div>';
      });
      html += '<div class="fld"><label>答案（字母）</label><input class="inp sm" data-edit="a" data-id="' + id + '" value="' + esc(q.a) + '"></div>';
      html += '<div class="fld full"><button class="btn sm" data-edit-act="addopt" data-id="' + id + '">+ 增加选项</button> <button class="btn sm" data-edit-act="delopt" data-id="' + id + '">− 删除末项</button></div>';
    } else {
      html += '<div class="fld full"><label>采分点（每行一条）</label><textarea class="sm" data-edit="k" data-id="' + id + '">' + esc((q.k || []).join("\n")) + '</textarea></div>';
    }
    html += '</div></div>';
    return html;
  }

  function applyEdit(el) {
    var id = el.dataset.id, f = el.dataset.edit;
    var q = S.questions.filter(function (x) { return x._id === id; })[0]; if (!q) return;
    var v = el.value;
    if (f === "o") q.o[parseInt(el.dataset.i, 10)] = v;
    else if (f === "k") q.k = v.split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
    else if (f === "a") q.a = v.toUpperCase().replace(/[^A-H]/g, "");
    else if (f === "pts") q.pts = parseInt(v, 10) || 0;
    else if (f === "sub") q.sub = v;
    else if (f === "t") {
      q.t = v;
      if (v === "p") { q.k = q.k || []; q.sub = q.sub || "简答"; q.pts = q.pts || 10; delete q.o; delete q.a; }
      else { q.o = q.o && q.o.length ? q.o : ["选项A", "选项B", "选项C", "选项D"]; q.a = q.a || "A"; delete q.k; delete q.pts; delete q.sub; }
      save(); renderEdit(); return;
    }
    else q[f] = v;
    save();
    // 不重绘，避免输入丢焦点；仅刷新列表摘要
    var row = document.querySelector('.pitem[data-id="' + id + '"] .pq');
    if (row && f === "q") row.textContent = q.q;
  }

  // 编辑页的增删选项
  document.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest("[data-edit-act]") : null;
    if (!b) return;
    var q = S.questions.filter(function (x) { return x._id === b.dataset.id; })[0]; if (!q) return;
    if (b.dataset.editAct === "addopt" && q.o.length < 8) q.o.push("新选项");
    if (b.dataset.editAct === "delopt" && q.o.length > 2) q.o.pop();
    save(); renderEdit();
  });

  /* ----- 4. 导出 ----- */
  function renderExport() {
    var act = activeQuestions();
    var html = '<div class="blk"><div class="blk-h"><span class="num">01</span>导出概览</div><div class="blk-b">';
    html += '<div class="sum"><div><div class="n">' + act.length + '</div><div class="l">参与刷题的题目</div></div>' +
      '<div><div class="n">' + S.questions.length + '</div><div class="l">题库总数</div></div>' +
      '<div><div class="n red">' + esc(S.meta.slug || "-") + '</div><div class="l">存储标识</div></div></div>';
    if (!act.length) html += '<div class="warns" style="margin-top:12px"><b>没有可导出的题目</b>请在「题型与卷面」中至少启用一种题型并勾选章节。</div>';
    html += '</div></div>';

    html += '<div class="blk"><div class="blk-h"><span class="num">02</span>导出</div><div class="blk-b"><div class="exgrid">';
    html += '<div class="excard"><h4>单文件 HTML</h4><p>所有代码、样式和题库都在一个 .html 里，双击即可刷题，便于发给他人。</p><button class="btn primary" id="btnExSingle"' + (act.length ? "" : " disabled") + '>导出单文件</button></div>';
    html += '<div class="excard"><h4>文件夹</h4><p>index.html + bank.js + runtime.css + runtime.js + README.md。想换题库只需替换 bank.js。</p><button class="btn" id="btnExFolder"' + (act.length ? "" : " disabled") + '>下载文件夹内容</button></div>';
    html += '<div class="excard"><h4>模板 JSON</h4><p>保存题库与配置，下次导入即可还原，适合长期留存。</p><button class="btn" id="btnExTpl">保存模板</button></div>';
    html += '<div class="excard"><h4>题库 JSON</h4><p>仅导出题库数据，便于交给其他程序使用。</p><button class="btn" id="btnExBank">导出题库</button></div>';
    html += '</div><div id="exStatus" class="status"></div></div></div>';

    html += '<div class="blk"><div class="blk-h"><span class="num">03</span>使用说明</div><div class="blk-b"><p class="small" style="margin:0">导出的程序包含：练习（章节/题型筛选、随机顺序、错题重刷）、错题本、模拟卷、统计与连对提示。详细说明见 README.md。</p></div></div>';
    view.innerHTML = html;

    $("#btnExSingle").onclick = function () { exportSingle(); };
    $("#btnExFolder").onclick = function () { exportFolder(); };
    $("#btnExTpl").onclick = function () { downloadText(JSON.stringify({ meta: S.meta, questions: S.questions, types: S.types, chapters: S.chapters }, null, 2), (S.meta.slug || "template") + ".template.json"); };
    $("#btnExBank").onclick = function () { downloadText(JSON.stringify({ meta: S.meta, questions: act }, null, 2), (S.meta.slug || "bank") + ".bank.json"); };
  }

  // 运行时需要的题库数据（只含参与刷题的题，并剔除编辑器字段）
  function bankPayload() {
    var act = activeQuestions();
    var types = [];
    Object.keys(S.types).forEach(function (k) { if (S.types[k].enabled) types.push(k); });
    var quiz = {};
    Object.keys(S.types).forEach(function (k) {
      var c = S.types[k];
      quiz[k] = { n: c.n, pts: c.pts, choice: !!c.choice };
    });
    return {
      meta: { title: S.meta.title, kicker: S.meta.kicker, subtitle: S.meta.subtitle, slug: S.meta.slug || "default", types: types, quiz: mapQuiz(quiz) },
      questions: act.map(function (q) {
        var o = { t: q.t, c: q.c, q: q.q };
        if (q.t === "p") { o.t = "p"; o.sub = q.sub || "简答"; o.pts = q.pts || 10; o.k = q.k || []; }
        else { o.o = q.o; o.a = q.a; }
        return o;
      })
    };
  }
  // 把编辑器的 "s/m/j/p:简答/p:论述" 卷面配置映射为运行时的 quiz 结构
  function mapQuiz(q) {
    return {
      s: { n: q.s.n, pts: q.s.pts },
      m: { n: q.m.n, pts: q.m.pts },
      j: { n: q.j.n, pts: q.j.pts },
      p: { short: q["p:简答"].n, essay: q["p:论述"].n, pts: q["p:简答"].pts, choice: !!q["p:论述"].choice }
    };
  }

  function downloadText(text, name) {
    var blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  }

  // 运行时源码由 生成器.html 内嵌（window.__RUNTIME_SRC__）
  function runtimeCss() { return window.__RUNTIME_CSS__ || ""; }
  function runtimeJs() { return window.__RUNTIME_JS__ || ""; }
  function readmeText() { return window.__README__ || ""; }

  function htmlShell(opts) {
    var title = esc(S.meta.title || "刷题");
    var head = '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1.0">\n<title>' + title + ' · 刷题</title>\n';
    if (opts.inlineCss) head += '<style>\n' + runtimeCss() + '\n</style>\n';
    else head += '<link rel="stylesheet" href="runtime.css">\n';
    head += '</head>\n<body>\n';
    var body = '<header class="hero"><div class="ink-svg" id="heroSvg"></div><div class="hero-inner">' +
      '<div class="hero-kicker"></div><h1 class="hero-title"><span class="press"></span><span class="main"></span></h1><div class="hero-sub"></div></div></header>\n' +
      '<nav class="tabs" id="tabs">' +
      '<button class="tab on" data-tab="practice">练习</button>' +
      '<button class="tab" data-tab="exam">模拟卷</button>' +
      '<button class="tab" data-tab="wrong">错题本</button>' +
      '<button class="tab" data-tab="stats">统计</button></nav>\n' +
      '<main class="app" id="view"></main>\n';
    if (opts.inlineBank) {
      body += '<script>\n' + opts.inlineBank + '\n</script>\n';
      body += '<script>\n' + runtimeJs() + '\n</script>\n';
    } else {
      body += '<script src="bank.js"></script>\n<script src="parser.js"></script>\n<script src="runtime.js"></script>\n';
    }
    return head + body + '</body>\n</html>';
  }

  function exportSingle() {
    var payload = bankPayload();
    if (!payload.questions.length) { toast("没有可导出的题目", false); return; }
    var html = htmlShell({ inlineCss: true, inlineBank: "window.STG = " + JSON.stringify(payload) + ";" });
    downloadText(html, (S.meta.slug || "quiz") + ".html");
    status("exStatus", "已生成单文件 HTML（" + payload.questions.length + " 题）", "ok");
  }

  function exportFolder() {
    var payload = bankPayload();
    if (!payload.questions.length) { toast("没有可导出的题目", false); return; }
    var indexHtml = htmlShell({ inlineCss: false, inlineBank: "" });
    var files = [
      ["index.html", indexHtml],
      ["bank.js", "window.STG = " + JSON.stringify(payload) + ";"],
      ["runtime.css", runtimeCss()],
      ["runtime.js", runtimeJs()],
      ["parser.js", parserSrc()],
      ["README.md", readmeText()]
    ];
    files.forEach(function (f) { downloadText(f[1], f[0]); });
    status("exStatus", "已依次下载 6 个文件，请放入同一文件夹；下载后可双击 index.html 打开", "ok");
  }

  function parserSrc() { return window.__PARSER_JS__ || ""; }

  /* ----- 5. 格式说明 ----- */
  function renderFormat() {
    var txt = readmeText();
    var html = '<div class="blk"><div class="blk-h"><span class="num">01</span>格式说明与题库提示词<span class="spacer"></span>' +
      '<button class="btn sm" id="btnCopyPrompt">复制题库格式提示词</button></div><div class="blk-b">';
    html += '<div class="md" id="mdBox">' + renderMd(txt) + '</div></div></div>';
    view.innerHTML = html;
    $("#btnCopyPrompt").onclick = function () {
      var m = txt.match(/>\s*你是一名题库整理助手[\s\S]*?(?=\n\n[^>]|\n\n输出示例)/);
      var prompt = m ? m[0].replace(/^>\s?/gm, "").trim() : txt;
      if (navigator.clipboard) navigator.clipboard.writeText(prompt).then(function () { toast("提示词已复制"); }, function () { toast("复制失败", false); });
    };
  }

  // 极简 Markdown 渲染（标题、列表、代码块、表格、引用、粗体、行内代码）
  function renderMd(src) {
    var lines = String(src || "").split("\n"), out = [], i = 0;
    function inline(s) {
      return esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    }
    while (i < lines.length) {
      var l = lines[i];
      if (/^```/.test(l)) {
        var buf = []; i++;
        while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
        i++; out.push("<pre><code>" + esc(buf.join("\n")) + "</code></pre>"); continue;
      }
      if (/^\|/.test(l) && lines[i + 1] && /^\|[-\s:|]+\|?$/.test(lines[i + 1])) {
        var head = l.split("|").slice(1, -1), rows = []; i += 2;
        while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++].split("|").slice(1, -1));
        out.push("<table><thead><tr>" + head.map(function (c) { return "<th>" + inline(c.trim()) + "</th>"; }).join("") + "</tr></thead><tbody>" +
          rows.map(function (r) { return "<tr>" + r.map(function (c) { return "<td>" + inline(c.trim()) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table>");
        continue;
      }
      if (/^>/.test(l)) {
        var qb = []; while (i < lines.length && /^>/.test(lines[i])) qb.push(lines[i++].replace(/^>\s?/, ""));
        out.push("<blockquote>" + renderMd(qb.join("\n")) + "</blockquote>"); continue;
      }
      if (/^#{1,4}\s/.test(l)) {
        var lv = l.match(/^(#+)/)[1].length;
        out.push("<h" + lv + ">" + inline(l.replace(/^#+\s*/, "")) + "</h" + lv + ">"); i++; continue;
      }
      if (/^\s*[-*]\s/.test(l)) {
        var ul = []; while (i < lines.length && /^\s*[-*]\s/.test(lines[i])) ul.push("<li>" + inline(lines[i++].replace(/^\s*[-*]\s/, "")) + "</li>");
        out.push("<ul>" + ul.join("") + "</ul>"); continue;
      }
      if (/^---+$/.test(l)) { out.push("<hr>"); i++; continue; }
      if (!l.trim()) { i++; continue; }
      out.push("<p>" + inline(l) + "</p>"); i++;
    }
    return out.join("\n");
  }

  /* ---------------- 顶部导航与启动 ---------------- */
  $$(".gtab").forEach(function (b) { b.addEventListener("click", function () { setTab(b.dataset.tab); }); });
  $("#gTitle") && ($("#gTitle").textContent = "");
  load();
  render();
  window.__GEN_STATE__ = S;
  // 调试/测试钩子
  window.__GEN_API__ = { bankPayload: bankPayload, htmlShell: htmlShell, runtimeCss: runtimeCss, runtimeJs: runtimeJs, parserSrc: parserSrc, readmeText: readmeText };
})();
