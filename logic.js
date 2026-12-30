/**
 * Pure text / search / duplicate logic. Runs unchanged in the browser, in Node (tests)
 * and in Apps Script. apps-script/Logic.js is a byte-identical copy (see tools/sync.js).
 */
var Logic = (function () {
  'use strict';

  function str(v) {
    return v === null || v === undefined ? '' : String(v);
  }

  function normalize(value) {
    return str(value)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\u05BE/g, ' ') // maqaf is a hyphen
      .replace(/[\u0591-\u05C7\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '') // niqqud, bidi marks
      .replace(/["'`\u00B4\u05F3\u05F4\u2018\u2019\u201C\u201D]/g, '') // geresh, gershayim, quotes
      .replace(/(\d)\.(?=\d)/g, '$1\u0001') // keep the dot in volume numbers such as 8.5
      .replace(/\./g, '')
      .replace(/[,\/#!$%^&*;:{}=\-_~()?\[\]<>|\\+@\u2013\u2014\u2026]/g, ' ')
      .replace(/\u0001/g, '.')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Returns the ISBN as 13 digits when possible (ISBN-10 is converted), else the cleaned input. */
  function normalizeIsbn(value) {
    var s = str(value).toUpperCase().replace(/[^0-9X]/g, '');
    if (/^\d{9}[\dX]$/.test(s)) {
      var core = '978' + s.slice(0, 9);
      return core + ean13CheckDigit(core);
    }
    return s;
  }

  function ean13CheckDigit(first12) {
    var sum = 0;
    for (var i = 0; i < 12; i++) sum += Number(first12.charAt(i)) * (i % 2 ? 3 : 1);
    return String((10 - (sum % 10)) % 10);
  }

  /** Any valid EAN-13. Many Hebrew books carry only a product barcode (often 729...), no ISBN. */
  function isEan13(value) {
    var s = String(value || '');
    if (!/^\d{13}$/.test(s)) return false;
    var sum = 0;
    for (var i = 0; i < 13; i++) sum += Number(s[i]) * (i % 2 ? 3 : 1);
    return sum % 10 === 0;
  }

  function isIsbn13(value) {
    var s = str(value);
    return /^97[89]\d{10}$/.test(s) && ean13CheckDigit(s.slice(0, 12)) === s.charAt(12);
  }

  function tokens(query) {
    var n = normalize(query);
    return n ? n.split(' ') : [];
  }

  function searchKey(book) {
    return normalize([book.title, book.author, book.series].map(str).join(' '));
  }

  function matchesTokens(key, toks) {
    for (var i = 0; i < toks.length; i++) {
      if (key.indexOf(toks[i]) === -1) return false;
    }
    return true;
  }

  function search(books, query) {
    var toks = tokens(query);
    if (!toks.length) return books.slice();
    return books.filter(function (b) {
      return matchesTokens(searchKey(b), toks);
    });
  }

  /**
   * hard:    a book in the library with the same ISBN, or the same title + author.
   * soft:    a book in the library with the same title only.
   * deleted: a book in the recycle bin that would be a hard match.
   * Two books that both have a volume number, and the numbers differ, are never duplicates
   * by title.
   */
  function findDuplicates(books, candidate, excludeId) {
    var out = { hard: [], soft: [], deleted: [] };
    var title = normalize(candidate.title);
    var author = normalize(candidate.author);
    var volume = normalize(candidate.volume);
    var isbn = normalizeIsbn(candidate.isbn);
    books.forEach(function (b) {
      if (excludeId && b.id === excludeId) return;
      var hard = b.deleted ? out.deleted : out.hard;
      if (isbn && normalizeIsbn(b.isbn) === isbn) {
        hard.push(b);
        return;
      }
      if (!title || normalize(b.title) !== title) return;
      var bv = normalize(b.volume);
      if (volume && bv && volume !== bv) return;
      if (normalize(b.author) === author) hard.push(b);
      else if (!b.deleted) out.soft.push(b);
    });
    return out;
  }

  var collator = new Intl.Collator('he', { numeric: true, sensitivity: 'base' });

  function compareText(a, b) {
    return collator.compare(str(a), str(b));
  }

  function compareVolume(a, b) {
    var x = parseFloat(a);
    var y = parseFloat(b);
    if (!isNaN(x) && !isNaN(y) && x !== y) return x - y;
    return compareText(a, b);
  }

  function compareByTitle(a, b) {
    return (
      compareText(a.series || a.title, b.series || b.title) ||
      compareVolume(a.volume, b.volume) ||
      compareText(a.title, b.title)
    );
  }

  function sortBooks(books, by) {
    var cmp = compareByTitle;
    if (by === 'author' || by === 'location') {
      cmp = function (a, b) {
        return compareText(a[by], b[by]) || compareByTitle(a, b);
      };
    }
    return books.slice().sort(cmp);
  }

  /** One CSV cell. A leading apostrophe keeps Excel and Sheets from evaluating the value as a formula. */
  function csvCell(value) {
    var s = str(value);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /**
   * Authors already in the library whose name matches what is being typed (3+ letters).
   * Every typed word must be the start of some word of the name, so "כרי" finds "כריסטופר רייך"
   * and "רייך" finds it too. Best matches first: name starting with the text, then most books.
   * location: where most of that author's books are, used to pre-select the location of a new book.
   */
  function suggestAuthors(books, query, limit) {
    var q = normalize(query);
    if (q.length < 3) return [];
    var qt = q.split(' ');
    var groups = {};
    books.forEach(function (b) {
      var key = normalize(b.author);
      if (!key) return;
      var g = groups[key] || (groups[key] = { key: key, author: str(b.author).trim(), count: 0, locs: {} });
      g.count++;
      g.locs[b.location] = (g.locs[b.location] || 0) + 1;
    });
    var out = Object.keys(groups).map(function (k) { return groups[k]; }).filter(function (g) {
      var words = g.key.split(' ');
      return qt.every(function (t) { return words.some(function (w) { return w.indexOf(t) === 0; }); });
    });
    out.sort(function (a, b) {
      var pa = a.key.indexOf(q) === 0 ? 0 : 1, pb = b.key.indexOf(q) === 0 ? 0 : 1;
      return pa - pb || b.count - a.count || a.key.localeCompare(b.key, 'he');
    });
    return out.slice(0, limit || 6).map(function (g) {
      var best = Object.keys(g.locs).sort(function (x, y) { return g.locs[y] - g.locs[x] || (x < y ? -1 : 1); })[0];
      return { author: g.author, count: g.count, location: best || '' };
    });
  }

  /** The usual location of an author whose full name is exactly this (ignoring case and punctuation), else ''. */
  function authorLocation(books, name) {
    var key = normalize(name);
    if (!key) return '';
    var locs = {};
    books.forEach(function (b) { if (normalize(b.author) === key) locs[b.location] = (locs[b.location] || 0) + 1; });
    return Object.keys(locs).sort(function (x, y) { return locs[y] - locs[x] || (x < y ? -1 : 1); })[0] || '';
  }

  // ---------- series ----------

  /** "3" -> 3, "8.5" -> 8.5. Anything else ("", "א", "1-2") is not a number: null. */
  function volumeNumber(v) {
    var s = str(v).trim();
    return /^\d{1,3}(\.\d)?$/.test(s) ? parseFloat(s) : null;
  }

  function commonest(counts) {
    return Object.keys(counts).sort(function (x, y) { return counts[y] - counts[x] || (x < y ? -1 : 1); })[0] || '';
  }

  /**
   * Every series in the library, one entry per name ignoring case and punctuation.
   * name: the spelling used most. volumes: the numeric ones, sorted, without repeats.
   * unknown: books of the series whose volume is empty or not a number.
   */
  function seriesIndex(books) {
    var groups = {};
    books.forEach(function (b) {
      var key = normalize(b.series);
      if (!key) return;
      var g = groups[key] || (groups[key] = { key: key, spellings: {}, authors: {}, count: 0, nums: {}, unknown: 0, ids: [] });
      var raw = str(b.series).replace(/\s+/g, ' ').trim();
      g.spellings[raw] = (g.spellings[raw] || 0) + 1;
      var a = str(b.author).trim();
      if (a) g.authors[a] = (g.authors[a] || 0) + 1;
      g.count++;
      g.ids.push(b.id);
      var n = volumeNumber(b.volume);
      if (n === null) g.unknown++;
      else g.nums[n] = true;
    });
    return Object.keys(groups).map(function (k) {
      var g = groups[k];
      var volumes = Object.keys(g.nums).map(Number).sort(function (x, y) { return x - y; });
      return {
        key: g.key, name: commonest(g.spellings), count: g.count, ids: g.ids,
        authors: Object.keys(g.authors).sort(function (x, y) { return g.authors[y] - g.authors[x] || (x < y ? -1 : 1); }),
        volumes: volumes, max: volumes.length ? volumes[volumes.length - 1] : null, unknown: g.unknown,
      };
    }).sort(function (a, b) { return compareText(a.name, b.name); });
  }

  /** The key a missing volume is remembered by (dismissed / already on the TBR list): series without punctuation + volume. */
  function missingKey(series, volume) {
    return normalize(series) + '|' + str(volume).trim();
  }

  /**
   * Volumes the library lacks: in each series, every whole number from 1 up to the highest owned volume
   * that is not owned. Volumes after the highest are not "missing" (we do not know whether the series goes on).
   * unknown: books of the series with no numeric volume, listed apart.
   * dismissed: Set/object of missingKey values to leave out; wanted: [{series, volume}] already on the TBR list.
   * Series with nothing to report are left out.
   */
  function missingVolumes(books, dismissed, wanted) {
    var skip = {};
    var add = function (k) { skip[k] = true; };
    if (dismissed) (typeof dismissed.forEach === 'function' ? dismissed : Object.keys(dismissed)).forEach(add);
    (wanted || []).forEach(function (w) {
      var n = volumeNumber(w.volume);
      if (n !== null) add(missingKey(w.series, String(n)));
    });
    var out = [];
    seriesIndex(books).forEach(function (s) {
      var have = {};
      s.volumes.forEach(function (n) { have[n] = true; });
      var missing = [];
      for (var i = 1; i < Math.floor(s.max || 0) + 1; i++) {
        if (!have[i] && !skip[missingKey(s.name, String(i))]) missing.push(i);
      }
      var unknown = [];
      if (s.unknown) {
        books.forEach(function (b) {
          if (normalize(b.series) === s.key && volumeNumber(b.volume) === null) unknown.push({ id: b.id, title: str(b.title) });
        });
      }
      if (missing.length || unknown.length) {
        out.push({ key: s.key, name: s.name, author: s.authors[0] || '', have: s.volumes, missing: missing, unknown: unknown });
      }
    });
    return out;
  }

  /** The spelling the library already uses for this series (ignoring case and punctuation), else the name as given. */
  function canonicalSeries(books, name) {
    var key = normalize(name);
    if (!key) return str(name);
    var spellings = {};
    books.forEach(function (b) {
      if (normalize(b.series) === key) {
        var raw = str(b.series).replace(/\s+/g, ' ').trim();
        spellings[raw] = (spellings[raw] || 0) + 1;
      }
    });
    return commonest(spellings) || str(name);
  }

  /**
   * Series already in the library whose name matches what is being typed (3+ letters), same rules as
   * suggestAuthors. next: the volume after the highest numbered one, to suggest for the new book.
   */
  function suggestSeries(books, query, limit) {
    var q = normalize(query);
    if (q.length < 3) return [];
    var qt = q.split(' ');
    var out = seriesIndex(books).filter(function (s) {
      var words = s.key.split(' ');
      return qt.every(function (t) { return words.some(function (w) { return w.indexOf(t) === 0; }); });
    });
    out.sort(function (a, b) {
      var pa = a.key.indexOf(q) === 0 ? 0 : 1, pb = b.key.indexOf(q) === 0 ? 0 : 1;
      return pa - pb || b.count - a.count || a.key.localeCompare(b.key, 'he');
    });
    return out.slice(0, limit || 6).map(function (s) {
      return { series: s.name, count: s.count, author: s.authors[0] || '', next: s.max === null ? '' : String(Math.floor(s.max) + 1) };
    });
  }

  var STOP_WORDS = ['של', 'את', 'על', 'עם', 'אל', 'מן', 'אני', 'הוא', 'היא', 'כל', 'לא', 'גם', 'אם', 'זה', 'זו', 'או', 'מה', 'מי', 'אין', 'יש'];

  var LETTER_VOLUMES = 'אבגדהוזחטי';

  /**
   * "הסיפור המושלם 3" -> { name: "הסיפור המושלם", volume: "3" }. Also "... כרך 3", "... חלק ב".
   * One or two digits only: "החדר 622" is a title, not volume 622. Else null.
   */
  function titleNumber(title) {
    var t = str(title).replace(/\s+/g, ' ').trim();
    var m = /^(.*\S)[\s,:\-\u2013]*(?:כרך|חלק|ספר)\s*(\d{1,2})$/.exec(t) || /^(.*\S)\s+(\d{1,2})$/.exec(t);
    var volume = m && String(parseInt(m[2], 10));
    if (!m) {
      m = /^(.*\S)[\s,:\-\u2013]*(?:כרך|חלק|ספר)\s+([אבגדהוזחטי])['\u05F3]?$/.exec(t);
      volume = m && String(LETTER_VOLUMES.indexOf(m[2]) + 1);
    }
    if (!m) return null;
    var name = m[1].replace(/[\s,:\-\u2013]+$/, '');
    return normalize(name).length >= 2 ? { name: name, volume: volume } : null;
  }

  /** "2026" / "2026-05" / "2026-05-17" -> comparable "YYYY-MM-DD" (a missing month or day counts as the first). */
  function fullDate(d) {
    var m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(str(d).trim());
    return m ? m[1] + '-' + (m[2] || '01') + '-' + (m[3] || '01') : '';
  }

  /**
   * From book search results, picks the book that is volume `volume` of `series`.
   * items: [{ title, subtitle, language, published, link, seriesNumber }]; today: "YYYY-MM-DD".
   * A result counts when it is in Hebrew, the series name is in its title, and either the search engine says it is
   * that number in the series or the title ends with that number ("הסיפור המושלם 3", "... כרך 3", "... חלק ג").
   * Returns { state: 'found' | 'upcoming' | 'none', title, date, url }. A year alone that is this year counts as out.
   * "none" only means this search found nothing: the book may still exist.
   */
  function pickNextVolume(items, series, volume, today) {
    var key = normalize(series), want = String(volume);
    var year = str(today).slice(0, 4);
    var matches = [];
    (items || []).forEach(function (it) {
      if (!it || (it.language && it.language !== 'he')) return;
      var full = [str(it.title), str(it.subtitle)].filter(Boolean).join(' ');
      if (!key || normalize(full).indexOf(key) === -1) return;
      var number = str(it.seriesNumber).trim() === want;
      if (!number) {
        var tn = titleNumber(it.title) || titleNumber(full);
        number = !!tn && tn.volume === want && normalize(tn.name).indexOf(key) !== -1;
      }
      if (!number) return;
      var date = str(it.published).trim();
      var full10 = fullDate(date);
      var out = date.length === 4 ? date > year : !!full10 && full10 > str(today);
      matches.push({ out: out, date: date, sort: full10 || '9999', title: full, url: str(it.link) });
    });
    if (!matches.length) return { state: 'none', title: '', date: '', url: '' };
    var published = matches.filter(function (m) { return !m.out; });
    var pool = published.length ? published : matches;
    pool.sort(function (a, b) { return a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0; });
    return { state: published.length ? 'found' : 'upcoming', title: pool[0].title, date: pool[0].date, url: pool[0].url };
  }

  // ---- Recommendations: books by the authors the library already has plenty of ----

  /** Genres of the library with how many books each has, most books first. "Unknown" and empty are left out. */
  function genreList(books) {
    var counts = {}, names = {};
    (books || []).forEach(function (b) {
      var g = str(b.genre).replace(/\s+/g, ' ').trim();
      var k = normalize(g);
      if (!k || k === normalize('לא ידוע')) return;
      counts[k] = (counts[k] || 0) + 1;
      names[k] = names[k] || g;
    });
    return Object.keys(counts).map(function (k) { return { genre: names[k], count: counts[k] }; })
      .sort(function (a, b) { return b.count - a.count || compareText(a.genre, b.genre); });
  }

  /** Authors with the most books in a genre: [{ author, count }], at most "limit", only those with 2 books or more. */
  function topAuthors(books, genre, limit) {
    var g = normalize(genre), counts = {}, names = {};
    (books || []).forEach(function (b) {
      var a = str(b.author).replace(/\s+/g, ' ').trim();
      var k = normalize(a);
      if (!k || normalize(b.genre) !== g) return;
      counts[k] = (counts[k] || 0) + 1;
      names[k] = names[k] || a;
    });
    return Object.keys(counts).filter(function (k) { return counts[k] >= 2; })
      .map(function (k) { return { author: names[k], count: counts[k] }; })
      .sort(function (a, b) { return b.count - a.count || compareText(a.author, b.author); })
      .slice(0, limit || 8);
  }

  /** The key a recommendation is remembered by (dismissed / already on the TBR list): title and author without punctuation. */
  function recommendKey(title, author) {
    return normalize(title) + '|' + normalize(author);
  }

  /**
   * Books from one search by author that are worth suggesting: Hebrew, really by that author, not already in the
   * library, not on the TBR list, not marked "not relevant". items: [{ title, subtitle, authors, language, published, link }].
   * dismissed: object keyed by recommendKey; wanted: [{ title }] on the TBR list. Newest first.
   * Returns [{ key, title, author, date, url, out }]; "out" is true for a book that is not out yet.
   */
  function recommendFrom(items, author, books, dismissed, wanted, today) {
    var want = normalize(author).split(' ').filter(function (w) { return w.length >= 2; });
    if (!want.length) return [];
    var owned = (books || []).map(function (b) { return normalize(b.title); }).filter(function (t) { return t.length >= 3; });
    (wanted || []).forEach(function (w) { var t = normalize(w.title); if (t.length >= 3) owned.push(t); });
    var year = str(today).slice(0, 4);
    var seen = {}, out = [];
    (items || []).forEach(function (it) {
      if (!it || (it.language && it.language !== 'he')) return;
      var title = str(it.title).replace(/\s+/g, ' ').trim();
      var t = normalize(title);
      if (t.length < 2 || seen[t]) return;
      var by = normalize(it.authors);
      if (!want.every(function (w) { return by.indexOf(w) !== -1; })) return;
      if (dismissed && dismissed[recommendKey(title, author)]) return;
      if (owned.some(function (o) { return o === t || (o.length >= 5 && t.indexOf(o) !== -1) || (t.length >= 5 && o.indexOf(t) !== -1); })) return;
      seen[t] = true;
      var date = str(it.published).trim();
      var full10 = fullDate(date);
      var notYet = date.length === 4 ? date > year : !!full10 && full10 > str(today);
      out.push({ key: recommendKey(title, author), title: title, author: author, date: date, url: str(it.link), out: notYet, sort: full10 || date });
    });
    out.sort(function (a, b) { return a.sort < b.sort ? 1 : a.sort > b.sort ? -1 : 0; });
    return out.map(function (x) { return { key: x.key, title: x.title, author: x.author, date: x.date, url: x.url, out: x.out }; });
  }

  function titleWords(title) {
    return str(title).trim().split(/\s+/).filter(function (w) { return normalize(w); });
  }

  /**
   * Proposes series for books that have none, for the owner to approve (nothing is applied here).
   *  existing: the title starts with the name of a series that is already in the library (same author).
   *  numbered: titles that end with a number: "שליחות חשאית 3" is volume 3 of "שליחות חשאית".
   *  prefix:   two or more books by one author that open with the same two or more words. No volume guess.
   * Returns [{ kind, name, author, items: [{ id, title, volume }] }], most reliable kinds first.
   */
  function suggestSeriesGroups(books) {
    var index = seriesIndex(books);
    var known = {};
    index.forEach(function (s) { known[s.key] = s; });
    var free = books.filter(function (b) { return !normalize(b.series) && normalize(b.title); });
    var groups = {};
    var used = {};
    var proposed = {}; // names proposed below as new series: other books of the same author can join them
    function add(kind, name, book, volume) {
      var key = kind + '|' + normalize(name) + '|' + normalize(book.author);
      var g = groups[key] || (groups[key] = { kind: kind, name: name, author: str(book.author).trim(), items: [] });
      g.items.push({ id: book.id, title: str(book.title), volume: volume });
      used[book.id] = true;
    }

    // Numbered titles, joined to a series the library already has when the name matches.
    free.forEach(function (b) {
      var t = titleNumber(b.title);
      if (!t) return;
      var s = known[normalize(t.name)];
      add(s ? 'existing' : 'numbered', s ? s.name : t.name, b, t.volume);
      if (!s && !proposed[normalize(t.name)]) proposed[normalize(t.name)] = { key: normalize(t.name), name: t.name, authors: [str(b.author).trim()], kind: 'numbered' };
    });
    var candidates = index.map(function (s) { return { key: s.key, name: s.name, authors: s.authors, kind: 'existing' }; })
      .concat(Object.keys(proposed).map(function (k) { return proposed[k]; }));

    // Titles that start with the name of an existing series by the same author.
    free.forEach(function (b) {
      if (used[b.id]) return;
      var nt = normalize(b.title);
      var hit = candidates.filter(function (s) {
        return s.key.split(' ').length >= 2 && nt.indexOf(s.key + ' ') === 0 &&
          s.authors.some(function (a) { return normalize(a) === normalize(b.author); });
      })[0];
      if (hit) add(hit.kind, hit.name, b, '');
    });

    // Same author, same opening words.
    var byAuthor = {};
    free.forEach(function (b) {
      if (used[b.id]) return;
      var w = titleWords(b.title).map(normalize);
      if (w.length < 2 || STOP_WORDS.indexOf(w[0]) !== -1 || STOP_WORDS.indexOf(w[1]) !== -1 || w[0].length < 2 || w[1].length < 2) return;
      var k = normalize(b.author) + '|' + w[0] + ' ' + w[1];
      (byAuthor[k] || (byAuthor[k] = [])).push(b);
    });
    Object.keys(byAuthor).forEach(function (k) {
      var list = byAuthor[k];
      if (list.length < 2) return;
      var first = titleWords(list[0].title);
      var n = 2;
      while (n < first.length && list.every(function (b) {
        var w = titleWords(b.title);
        return w.length > n && normalize(w[n]) === normalize(first[n]);
      })) n++;
      var name = first.slice(0, n).join(' ').replace(/[\s,:\-\u2013]+$/, '');
      var s = candidates.filter(function (c) { return c.key === normalize(name); })[0];
      list.forEach(function (b) { add(s ? s.kind : 'prefix', s ? s.name : name, b, ''); });
    });

    var order = { existing: 0, numbered: 1, prefix: 2 };
    return Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (a, b) {
      return order[a.kind] - order[b.kind] || compareText(a.name, b.name);
    }).map(function (g) {
      // Known volumes in order, the ones without a guess last.
      g.items.sort(function (x, y) {
        return (x.volume ? 0 : 1) - (y.volume ? 0 : 1) || compareVolume(x.volume, y.volume) || compareText(x.title, y.title);
      });
      return g;
    });
  }

  return {
    volumeNumber: volumeNumber,
    seriesIndex: seriesIndex,
    missingKey: missingKey,
    missingVolumes: missingVolumes,
    pickNextVolume: pickNextVolume,
    genreList: genreList,
    topAuthors: topAuthors,
    recommendKey: recommendKey,
    recommendFrom: recommendFrom,
    canonicalSeries: canonicalSeries,
    suggestSeries: suggestSeries,
    suggestSeriesGroups: suggestSeriesGroups,
    suggestAuthors: suggestAuthors,
    authorLocation: authorLocation,
    csvCell: csvCell,
    normalize: normalize,
    normalizeIsbn: normalizeIsbn,
    isIsbn13: isIsbn13,
    isEan13: isEan13,
    tokens: tokens,
    searchKey: searchKey,
    matchesTokens: matchesTokens,
    search: search,
    findDuplicates: findDuplicates,
    sortBooks: sortBooks,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Logic;
