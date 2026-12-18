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

  return {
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
