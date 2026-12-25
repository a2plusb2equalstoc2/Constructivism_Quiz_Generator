/* ==========================================================================
   构成主义刷题 · 题库解析器（浏览器 / Node 通用）
   支持 Markdown / 纯文本题库；docx 由生成器先抽取文字再交给本解析器
   ========================================================================== */
(function (root) {
  "use strict";

  var TYPE_NAMES = { s: "单项选择题", m: "多项选择题", j: "判断题", p: "主观题" };

  function joinSmart(a, b) {
    if (!a) return b; if (!b) return a;
    var isAscii = function (c) {
      var ch = String.fromCharCode(c);
      return c < 128 && /[A-Za-z0-9)\]]/.test(ch);
    };
    var aLast = a.charCodeAt(a.length - 1), bFirst = b.charCodeAt(0);
    var bAscii = bFirst < 128 && /[A-Za-z0-9(\[]/.test(String.fromCharCode(bFirst));
    return (isAscii(aLast) && bAscii) ? a + " " + b : a + b;
  }

  function normLetters(s) {
    var up = String(s || "").toUpperCase().replace(/[^A-H]/g, "");
    var seen = {}, out = [];
    for (var i = 0; i < up.length; i++) if (!seen[up[i]]) { seen[up[i]] = 1; out.push(up[i]); }
    return out.sort();
  }

  function isTrueFalseWord(w) {
    return /^(正确|对|√|✓|T|TRUE|是)$/i.test(w);
  }
  function isFalseWord(w) {
    return /^(错误|错|×|✗|✕|F|FALSE|否)$/i.test(w);
  }

  /* ---------- 标题识别 ---------- */
  function parseHeading(raw) {
    var s = String(raw || "").replace(/^#{1,6}\s*/, "").replace(/\*\*|__/g, "").trim();
    if (!s || s.length > 44) return null;
    // 章节标题
    var cm = s.match(/^(第[一二三四五六七八九十百零两\d]+[章节篇]|导言|绪论|序言|序章|引言|附则)/);
    if (cm && !/答案/.test(s)) {
      var v = cm[1];
      if (v.length > 3 && v.charAt(v.length - 1) === "节") v = v.slice(0, -1) + "章";
      return { kind: "chapter", value: v };
    }
    // 题型标题：去掉"一、""（一）"等前缀
    var s2 = s.replace(/^[（(]?[一二三四五六七八九十]+[）)]?\s*[、.．:：]?\s*/, "").trim();
    if (s2.length > 30) return null;
    var t = s2.match(/^(单项选择题|单项选择|单选题|多项选择题|多项选择|多选题|判断题|判断正误|简答题|简答|论述题|论述|主观题|问答题)/);
    if (!t) return null;
    var w = t[1];
    if (/^单选/.test(w) || w === "单项选择题" || w === "单项选择") return { kind: "type", t: "s" };
    if (/^多选/.test(w) || w === "多项选择题" || w === "多项选择") return { kind: "type", t: "m" };
    if (/^判断/.test(w)) return { kind: "type", t: "j" };
    if (/^简答/.test(w)) return { kind: "type", t: "p", sub: "简答" };
    if (/^论述/.test(w)) return { kind: "type", t: "p", sub: "论述" };
    return { kind: "type", t: "p", sub: "简答" };
  }

  /* ---------- 选项拆分 ---------- */
  function splitOptions(s) {
    var re = /(^|[\s　])([A-H])\s*[.、．:：)）]\s*/g;
    var out = [], m, last = null;
    while ((m = re.exec(s))) {
      if (last) out[out.length - 1].text = s.slice(last.end, m.index).trim();
      out.push({ k: m[2], text: "" });
      last = { end: re.lastIndex };
    }
    if (out.length) out[out.length - 1].text = s.slice(last.end).trim();
    return out;
  }

  function tryOptions(line, cur) {
    var s = String(line || "").replace(/^[-*•+]\s+/, "");
    if (!/^[A-H]\s*[.、．:：)）]/.test(s) && !/[A-H]\s*[.、．:：)）]\s*\S.*?\s[A-H]\s*[.、．:：)）]/.test(s)) return false;
    var parts = splitOptions(s);
    if (!parts.length) return false;
    // 行首字母必须是 A 或已有选项之后的下一个字母，避免把题干当选项
    var expected = String.fromCharCode(65 + cur.opts.length);
    if (parts[0].k !== expected && parts[0].k !== "A") return false;
    parts.forEach(function (p) { cur.opts.push({ k: p.k, text: p.text }); });
    return true;
  }

  /* ---------- 单题收尾 ---------- */
  function finish(cur, warns) {
    var stem = (cur.q || "").trim().replace(/\s{2,}/g, " ");
    var ansRaw = (cur.ans || "").trim();
    if (!stem && !cur.opts.length) return null;
    var type = cur.type || null;

    // 题干括号中的答案（选择题）
    if (!ansRaw) {
      var pm = stem.match(/[（(]\s*([A-H](?:\s*[、,，]?\s*[A-H]){0,3})\s*[）)]/);
      if (pm) { ansRaw = pm[1]; stem = stem.replace(pm[0], "（　）"); }
      else {
        var jm = stem.match(/[（(]\s*(正确|错误|对|错|√|×|T|F)\s*[）)]/);
        if (jm) { ansRaw = jm[1]; stem = stem.replace(jm[0], "（　）"); }
      }
    }
    // 分值（从题干中剥离）
    var pts = 0;
    var ptsm = stem.match(/[（(]\s*(\d{1,3})\s*分\s*[）)]/);
    if (ptsm) { pts = parseInt(ptsm[1], 10); stem = stem.replace(ptsm[0], "").trim(); }

    var letters = normLetters(ansRaw);
    var tf = isTrueFalseWord(ansRaw) ? true : (isFalseWord(ansRaw) ? false : null);

    if (!type) {
      if (cur.opts.length) type = letters.length > 1 ? "m" : "s";
      else if (tf !== null) type = "j";
      else if (cur.points.length || cur.sub) type = "p";
      else return null;
    }

    if (type === "p") {
      var sub = cur.sub === "论述" ? "论述" : "简答";
      var keys = cur.points.slice();
      if (!keys.length && ansRaw) {
        keys = ansRaw.split(/[；;]\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
      }
      if (sub === "论述" && !pts) pts = 30;
      if (!pts) pts = 10;
      if (!keys.length) warns.push("主观题缺采分点：" + stem.slice(0, 18));
      return { t: "p", c: cur.chapter || "未分章", sub: sub, q: stem, pts: pts, k: keys };
    }

    // 判断题：统一为 正确 / 错误
    if (type === "j") {
      var optsJ = ["正确", "错误"];
      var aJ = "";
      if (tf === true) aJ = "A";
      else if (tf === false) aJ = "B";
      else if (letters.length) aJ = letters[0] === "A" ? "A" : "B";
      if (!aJ) warns.push("判断题缺答案：" + stem.slice(0, 18));
      return { t: "j", c: cur.chapter || "未分章", q: stem, o: optsJ, a: aJ };
    }

    var opts = cur.opts.map(function (o) { return o.text; }).filter(function (s) { return s !== ""; });
    if (opts.length < 2) { warns.push("选项不足：" + stem.slice(0, 18)); return null; }

    var a = letters.join("");
    if (!a) warns.push("缺答案：" + stem.slice(0, 18));
    if (type === "s" && letters.length > 1) type = "m";
    // 校验字母是否超出选项范围
    var valid = letters.filter(function (L) { return L.charCodeAt(0) - 65 < opts.length; });
    if (valid.length !== letters.length) warns.push("答案字母超出选项范围：" + stem.slice(0, 18));
    a = valid.join("");
    if (type === "m" && valid.length === 1) { /* 保留多选，提醒检查 */ warns.push("多选题只有一个答案：" + stem.slice(0, 18)); }

    var q = { t: type, c: cur.chapter || "未分章", q: stem, o: opts, a: a };
    if (type === "m") q.multi = true;
    return q;
  }

  /* ---------- 主解析 ---------- */
  function parseText(text, opts) {
    opts = opts || {};
    var warns = [], out = [];
    if (!text) return { qs: out, warns: ["文件内容为空"] };
    text = String(text).replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").replace(/[\u200b-\u200f\ufeff]/g, "");
    // 全角字母数字转半角
    text = text.replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });

    var lines = text.split("\n");
    var chapter = opts.chapter || "", type = opts.type || null, sub = opts.sub || null, cur = null;

    function flush() {
      if (!cur) return;
      var q = finish(cur, warns);
      if (q) out.push(q);
      cur = null;
    }

    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i].replace(/\s+$/, "");
      var t = raw.replace(/\*\*|__/g, "").trim();
      if (!t) continue;
      if (/^([-*_=—]{3,}|\|?[-: ]+\|[-|: ]*)$/.test(t)) continue;
      // 单独一行的页码
      if (/^\d{1,4}$/.test(t)) continue;

      var h = parseHeading(t);
      if (h) {
        flush();
        if (h.kind === "chapter") { chapter = h.value; }
        else { type = h.t; sub = h.sub || null; }
        continue;
      }

      // 题目起始：1. xxx / 1、xxx
      var qm = t.match(/^(\d{1,4})\s*[.、．]\s+(\S.*)$/);
      if (!qm) qm = t.match(/^(\d{1,4})[.、．]([\u4e00-\u9fa5（(【《“"A-Za-z].*)$/);
      if (qm) {
        flush();
        cur = { no: qm[1], q: qm[2], opts: [], ans: "", points: [], chapter: chapter, type: type, sub: sub };
        continue;
      }
      if (!cur) continue;

      // 答案行
      var am = t.match(/^(?:正确|参考|标准)?答案\s*[：:]\s*(.*)$/) ||
               t.match(/^【答案】\s*[：:]?\s*(.*)$/) ||
               t.match(/^答案\s*([A-Ha-h正确对错√×]{1,8})$/);
      if (am) { cur.ans = (am[1] || "").trim(); continue; }

      // 选项行
      if (tryOptions(t, cur)) continue;

      // 主观题采分点
      var pm2 = t.match(/^(?:[-*•·–—]\s+|\d{1,2}[)）]\s*|[（(]\d{1,2}[）)]\s*)(\S.*)$/);
      if (pm2 && (cur.type === "p" || cur.sub || (!cur.opts.length && !cur.ans))) {
        cur.points.push(pm2[1].trim());
        continue;
      }

      // 其余并入选项或题干
      if (cur.opts.length) cur.opts[cur.opts.length - 1].text = joinSmart(cur.opts[cur.opts.length - 1].text, t);
      else cur.q = joinSmart(cur.q, t);
    }
    flush();

    if (!opts.quiet) warns = warns.slice(0, 12);
    return { qs: out, warns: warns };
  }

  /* ---------- 去重键 ---------- */
  function dedupeKey(q) {
    return (q.t || "") + "|" + String(q.q || "").replace(/\s+/g, "");
  }

  root.STGParser = {
    parseText: parseText,
    parseHeading: parseHeading,
    splitOptions: splitOptions,
    normLetters: normLetters,
    joinSmart: joinSmart,
    dedupeKey: dedupeKey,
    TYPE_NAMES: TYPE_NAMES
  };
})(typeof window !== "undefined" ? window : globalThis);
