/**
 * Business rules for every write action. Pure: takes the current state and returns the
 * changes to persist, so the Apps Script backend and the browser mock share it.
 * apps-script/Core.js is a byte-identical copy (see tools/sync.js).
 *
 * state: { books: [all books, incl. deleted], locations: [], genres: [] }
 * ctx:   { email, now (ISO string), uuid: () => string, hash: (string) => string }
 * returns { inserts: [book], updates: [book], removes: [id], lists: {locations?, genres?}, logs: [] }
 */
var Core = (function () {
  'use strict';

  // Resolved on first use: Apps Script loads files alphabetically, so Logic is not defined yet.
  var L = null;

  var PUBLIC_FIELDS = ['id', 'title', 'author', 'genre', 'location', 'series', 'volume', 'isbn', 'lentTo', 'lentDate'];
  var LIST_KINDS = { location: 'locations', genre: 'genres' };

  function fail(code, details) {
    var e = new Error(code);
    e.code = code;
    e.details = details || null;
    throw e;
  }

  /**
   * Opaque version of a book, used to detect concurrent changes: a short hash of the 10 public
   * fields, in PUBLIC_FIELDS order. v is served to anonymous viewers, so nothing else from the
   * row may go into it. Hashing emails or timestamps would let anyone confirm a guess offline.
   */
  function version(book, hash) {
    return hash(JSON.stringify(PUBLIC_FIELDS.map(function (f) { return String(book[f] || ''); })));
  }

  function publicFields(book) {
    var out = {};
    PUBLIC_FIELDS.forEach(function (f) { out[f] = book[f] || ''; });
    return out;
  }

  /** What anonymous viewers get: the 10 public fields plus v. */
  function snapshot(state, hash) {
    return {
      books: state.books.filter(function (b) { return !b.deleted; }).map(function (b) {
        var out = publicFields(b);
        out.v = version(b, hash);
        return out;
      }),
      locations: state.locations.slice(),
      genres: state.genres.slice(),
    };
  }

  function cleanText(v, field, max) {
    if (v === null || v === undefined) return '';
    if (typeof v !== 'string') fail('VALIDATION', { field: field });
    var s = v.replace(/\s+/g, ' ').trim();
    if (s.length > (max || 300)) fail('VALIDATION', { field: field, reason: 'too_long' });
    return s;
  }

  function findBook(state, id) {
    for (var i = 0; i < state.books.length; i++) {
      if (id && state.books[i].id === id) return state.books[i];
    }
    return fail('NOT_FOUND');
  }

  function liveBook(state, id) {
    var b = findBook(state, id);
    if (b.deleted) fail('NOT_FOUND');
    return b;
  }

  function checkVersion(book, payload, ctx) {
    if (payload.v !== version(book, ctx.hash)) fail('CONFLICT');
  }

  /** Stamps a modified book. updatedAt moves forward even within the same millisecond. */
  function touch(book, ctx) {
    var prev = Date.parse(book.updatedAt);
    var now = Date.parse(ctx.now);
    book.updatedAt = !isNaN(prev) && prev >= now ? new Date(prev + 1).toISOString() : ctx.now;
    book.updatedBy = ctx.email;
  }

  function isRealDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + 'T00:00:00Z');
    // Round-trip: JavaScript would otherwise accept 31 February as 3 March.
    return !isNaN(d) && d.toISOString().slice(0, 10) === s;
  }

  function copy(o) {
    return JSON.parse(JSON.stringify(o));
  }

  function emptyResult() {
    return { inserts: [], updates: [], removes: [], lists: {}, logs: [] };
  }

  function logEntry(ctx, action, book, before, after) {
    return {
      time: ctx.now, email: ctx.email, action: action,
      bookId: book ? book.id : '', title: book ? book.title : '',
      before: before ? JSON.stringify(before) : '', after: after ? JSON.stringify(after) : '',
    };
  }

  function readFields(state, payload, out) {
    var f = {
      title: cleanText(payload.title, 'title'),
      author: cleanText(payload.author, 'author'),
      location: cleanText(payload.location, 'location', 100),
      genre: cleanText(payload.genre, 'genre', 100),
      series: cleanText(payload.series, 'series'),
      volume: cleanText(payload.volume, 'volume', 50),
      isbn: cleanText(payload.isbn, 'isbn', 40),
    };
    ['title', 'author', 'location'].forEach(function (k) {
      if (!f[k]) fail('VALIDATION', { field: k, reason: 'required' });
    });
    if (f.isbn && !/^(\d{9}[\dXx]|\d{13})$/.test(f.isbn.replace(/[\s-]/g, ''))) fail('VALIDATION', { field: 'isbn' });
    ['location', 'genre'].forEach(function (kind) {
      var key = LIST_KINDS[kind];
      var value = f[kind];
      if (!value || state[key].indexOf(value) !== -1) return;
      var isNew = payload[kind === 'location' ? 'newLocation' : 'newGenre'] === true;
      if (!isNew) fail('VALIDATION', { field: kind, reason: 'unknown_value' });
      // "Fantasy " and "fantasy" should reuse the existing value rather than create a twin.
      var twin = state[key].filter(function (x) { return L.normalize(x) === L.normalize(value); })[0];
      if (twin) f[kind] = twin;
      else out.lists[key] = state[key].concat([value]);
    });
    // "הארי פוטר" and "הארי  פוטר." are the same series: reuse the spelling the library already has.
    if (f.series) f.series = L.canonicalSeries(state.books, f.series);
    return f;
  }

  function checkDuplicates(state, fields, payload, excludeId) {
    var d = L.findDuplicates(state.books, fields, excludeId);
    var brief = function (b) {
      return { id: b.id, title: b.title, author: b.author, location: b.location, volume: b.volume || '' };
    };
    // Each warning has to be accepted separately: allow is the list of levels the user confirmed.
    var allow = Array.isArray(payload.allow) ? payload.allow : [];
    var check = function (level, matches) {
      if (matches.length && allow.indexOf(level) === -1) {
        fail('DUPLICATE', { level: level, matches: matches.slice(0, 5).map(brief) });
      }
    };
    check('hard', d.hard);
    // The recycle bin only matters for new rows: the offer is "restore instead of adding".
    if (!excludeId) check('deleted', d.deleted);
    if (!d.hard.length) check('soft', d.soft);
  }

  var actions = {
    add: function (state, p, ctx, out) {
      var id = cleanText(p.id, 'id', 64);
      if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) fail('VALIDATION', { field: 'id' });
      // The client picks the id, so a retry after a lost response does not add the book twice.
      if (id && state.books.some(function (b) { return b.id === id; })) return;
      var f = readFields(state, p, out);
      checkDuplicates(state, f, p, null);
      var book = {
        id: id || ctx.uuid(),
        title: f.title, author: f.author, genre: f.genre, location: f.location,
        series: f.series, volume: f.volume, isbn: f.isbn, lentTo: '', lentDate: '',
        createdBy: ctx.email, createdAt: ctx.now, updatedBy: ctx.email, updatedAt: ctx.now,
        deleted: false, deletedBy: '', deletedAt: '',
      };
      out.inserts.push(book);
      out.logs.push(logEntry(ctx, 'add', book, null, book));
    },

    edit: function (state, p, ctx, out) {
      var old = liveBook(state, p.id);
      checkVersion(old, p, ctx);
      var f = readFields(state, p, out);
      var identityChanged = ['title', 'author', 'series', 'volume', 'isbn'].some(function (k) {
        return f[k] !== (old[k] || '');
      });
      if (identityChanged) checkDuplicates(state, f, p, old.id);
      var book = copy(old);
      Object.keys(f).forEach(function (k) { book[k] = f[k]; });
      touch(book, ctx);
      out.updates.push(book);
      out.logs.push(logEntry(ctx, 'edit', book, old, book));
    },

    'delete': function (state, p, ctx, out) {
      var old = liveBook(state, p.id);
      checkVersion(old, p, ctx);
      var book = copy(old);
      book.deleted = true;
      book.deletedBy = ctx.email;
      book.deletedAt = ctx.now;
      touch(book, ctx);
      out.updates.push(book);
      out.logs.push(logEntry(ctx, 'delete', book, old, book));
    },

    restore: function (state, p, ctx, out) {
      var old = findBook(state, p.id);
      if (!old.deleted) return;
      var book = copy(old);
      book.deleted = false;
      book.deletedBy = '';
      book.deletedAt = '';
      touch(book, ctx);
      // Its location or genre may have been removed from the lists while it was in the bin.
      Object.keys(LIST_KINDS).forEach(function (kind) {
        var key = LIST_KINDS[kind];
        if (book[kind] && state[key].indexOf(book[kind]) === -1) out.lists[key] = state[key].concat([book[kind]]);
      });
      out.updates.push(book);
      out.logs.push(logEntry(ctx, 'restore', book, old, book));
    },

    purge: function (state, p, ctx, out) {
      var old = findBook(state, p.id);
      if (!old.deleted) fail('VALIDATION', { reason: 'not_deleted' });
      out.removes.push(old.id);
      out.logs.push(logEntry(ctx, 'purge', old, old, null));
    },

    lend: function (state, p, ctx, out) {
      var old = liveBook(state, p.id);
      checkVersion(old, p, ctx);
      if (old.lentTo) fail('CONFLICT');
      var to = cleanText(p.lentTo, 'lentTo', 100);
      if (!to) fail('VALIDATION', { field: 'lentTo', reason: 'required' });
      var date = cleanText(p.lentDate, 'lentDate', 10);
      if (!isRealDate(date)) fail('VALIDATION', { field: 'lentDate' });
      var book = copy(old);
      book.lentTo = to;
      book.lentDate = date;
      touch(book, ctx);
      out.updates.push(book);
      out.logs.push(logEntry(ctx, 'lend', book, old, book));
    },

    'return': function (state, p, ctx, out) {
      var old = liveBook(state, p.id);
      checkVersion(old, p, ctx);
      if (!old.lentTo) fail('CONFLICT');
      var book = copy(old);
      book.lentTo = '';
      book.lentDate = '';
      touch(book, ctx);
      out.updates.push(book);
      out.logs.push(logEntry(ctx, 'return', book, old, book));
    },

    /**
     * Sets series and volume on many books at once (the "complete series" screen).
     * payload.items: [{ id, v, series, volume, title? }]. title is optional (fixes a typo while completing a series).
     * Books whose values would not change are skipped.
     */
    setSeries: function (state, p, ctx, out) {
      var items = Array.isArray(p.items) ? p.items : null;
      if (!items || !items.length || items.length > 200) fail('VALIDATION', { field: 'items' });
      var seen = {};
      items.forEach(function (it) {
        if (!it || typeof it !== 'object' || seen[it.id]) fail('VALIDATION', { field: 'items' });
        seen[it.id] = true;
        var old = liveBook(state, it.id);
        checkVersion(old, it, ctx);
        var series = cleanText(it.series, 'series');
        var volume = cleanText(it.volume, 'volume', 50);
        if (volume && !series) fail('VALIDATION', { field: 'series', reason: 'required' });
        if (series) series = L.canonicalSeries(state.books.concat(out.updates), series);
        var title = it.title === undefined ? old.title : cleanText(it.title, 'title');
        if (!title) fail('VALIDATION', { field: 'title', reason: 'required' });
        if (series === (old.series || '') && volume === (old.volume || '') && title === old.title) return;
        var book = copy(old);
        book.title = title;
        book.series = series;
        book.volume = volume;
        touch(book, ctx);
        out.updates.push(book);
        out.logs.push(logEntry(ctx, 'edit', book, old, book));
      });
    },

    /** Renames a series everywhere. A name that matches another series (ignoring case and punctuation) merges them. */
    renameSeries: function (state, p, ctx, out) {
      var from = cleanText(p.name, 'name');
      var to = cleanText(p.newName, 'newName');
      if (!from) fail('VALIDATION', { field: 'name', reason: 'required' });
      if (!to) fail('VALIDATION', { field: 'newName', reason: 'required' });
      var key = L.normalize(from);
      var count = 0;
      state.books.forEach(function (b) {
        if (L.normalize(b.series) !== key || b.series === to) return;
        var n = copy(b);
        n.series = to;
        touch(n, ctx);
        out.updates.push(n);
        count++;
      });
      if (!count) {
        if (!state.books.some(function (b) { return L.normalize(b.series) === key; })) fail('NOT_FOUND');
        return;
      }
      out.logs.push(logEntry(ctx, 'edit', null, { kind: 'series', value: from }, { kind: 'series', value: to, books: count }));
    },

    addValue: function (state, p, ctx, out) {
      var key = listKey(p.kind);
      var value = cleanText(p.value, 'value', 100);
      if (!value) fail('VALIDATION', { field: 'value', reason: 'required' });
      if (state[key].some(function (x) { return L.normalize(x) === L.normalize(value); })) fail('EXISTS');
      out.lists[key] = state[key].concat([value]);
      out.logs.push(logEntry(ctx, 'add', null, null, { kind: p.kind, value: value }));
    },

    renameValue: function (state, p, ctx, out) {
      var key = listKey(p.kind);
      var from = p.value;
      var to = cleanText(p.newValue, 'newValue', 100);
      if (!to) fail('VALIDATION', { field: 'newValue', reason: 'required' });
      if (state[key].indexOf(from) === -1) fail('NOT_FOUND');
      if (from === to) return;
      if (state[key].some(function (x) { return x !== from && L.normalize(x) === L.normalize(to); })) fail('EXISTS');
      out.lists[key] = state[key].map(function (x) { return x === from ? to : x; });
      var count = moveBooks(state, p.kind, from, to, ctx, out, true);
      out.logs.push(logEntry(ctx, 'edit', null, { kind: p.kind, value: from }, { kind: p.kind, value: to, books: count }));
    },

    removeValue: function (state, p, ctx, out) {
      var key = listKey(p.kind);
      var value = p.value;
      if (state[key].indexOf(value) === -1) fail('NOT_FOUND');
      var used = state.books.filter(function (b) { return !b.deleted && b[p.kind] === value; }).length;
      var moved = 0;
      if (used) {
        if (!p.moveTo) fail('IN_USE', { count: used });
        if (p.moveTo === value || state[key].indexOf(p.moveTo) === -1) fail('VALIDATION', { field: 'moveTo' });
        moved = moveBooks(state, p.kind, value, p.moveTo, ctx, out, false);
      }
      out.lists[key] = state[key].filter(function (x) { return x !== value; });
      out.logs.push(logEntry(ctx, 'delete', null, { kind: p.kind, value: value },
        moved ? { kind: p.kind, movedTo: p.moveTo, books: moved } : null));
    },
  };

  function listKey(kind) {
    if (!Object.prototype.hasOwnProperty.call(LIST_KINDS, kind)) fail('VALIDATION', { field: 'kind' });
    return LIST_KINDS[kind];
  }

  function moveBooks(state, kind, from, to, ctx, out, includeDeleted) {
    var count = 0;
    state.books.forEach(function (b) {
      if (b[kind] !== from || (b.deleted && !includeDeleted)) return;
      var n = copy(b);
      n[kind] = to;
      touch(n, ctx);
      out.updates.push(n);
      count++;
    });
    return count;
  }

  function run(state, action, payload, ctx) {
    if (!Object.prototype.hasOwnProperty.call(actions, action)) fail('UNKNOWN_ACTION');
    if (!L) L = typeof Logic !== 'undefined' ? Logic : require('./logic.js');
    var out = emptyResult();
    actions[action](state, payload || {}, ctx, out);
    return out;
  }

  /** Returns a new state with the changes applied. */
  function apply(state, out) {
    var byId = {};
    out.updates.forEach(function (b) { byId[b.id] = b; });
    var books = state.books
      .filter(function (b) { return out.removes.indexOf(b.id) === -1; })
      .map(function (b) { return byId[b.id] || b; })
      .concat(out.inserts);
    return {
      books: books,
      locations: out.lists.locations || state.locations,
      genres: out.lists.genres || state.genres,
    };
  }

  function deletedBooks(state) {
    return state.books.filter(function (b) { return b.deleted; }).map(function (b) {
      var o = publicFields(b);
      o.deletedBy = b.deletedBy;
      o.deletedAt = b.deletedAt;
      return o;
    });
  }

  return { run: run, apply: apply, snapshot: snapshot, version: version, deletedBooks: deletedBooks };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Core;
