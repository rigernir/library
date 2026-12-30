/**
 * Backend access. Both implementations expose:
 *   load() -> snapshot            (public)
 *   call(action, payload) -> data (needs a signed-in user)
 *   getSession() / signOut() / renderSignIn(element, onSignedIn)
 * Failures are thrown as { code, details }.
 */
(function () {
  'use strict';
  var cfg = window.CONFIG || {};

  function apiError(code, details) {
    var e = new Error(code);
    e.code = code;
    e.details = details || null;
    return e;
  }

  function createRemote() {
    // The ID token lives only in this variable. It is never written to any storage.
    var token = null;
    // Not a credential: only remembers that this browser signed in before, so that
    // silent sign-in is attempted on page load and anonymous viewers see no Google prompt.
    var HINT_KEY = 'riger-library-signed-in';
    var gisReady = null;
    var onCredential = function () {};

    function hint(value) {
      try {
        if (value === undefined) return localStorage.getItem(HINT_KEY) === '1';
        if (value) localStorage.setItem(HINT_KEY, '1');
        else localStorage.removeItem(HINT_KEY);
      } catch (e) { /* storage unavailable */ }
      return false;
    }
    // Earlier versions of this file stored the token here.
    try { localStorage.removeItem('riger-library-token'); } catch (e) { /* storage unavailable */ }

    function decode(t) {
      // Used only for the expiry time on the client. The server does the real verification.
      var part = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (part.length % 4) part += '=';
      return JSON.parse(atob(part));
    }

    function loadGis() {
      if (!gisReady) {
        gisReady = new Promise(function (resolve, reject) {
          var s = document.createElement('script');
          s.src = 'https://accounts.google.com/gsi/client';
          s.async = true;
          s.onload = function () {
            google.accounts.id.initialize({
              client_id: cfg.GOOGLE_CLIENT_ID,
              auto_select: true,
              callback: function (resp) {
                token = resp.credential;
                hint(true);
                onCredential();
              },
            });
            resolve();
          };
          s.onerror = function () {
            gisReady = null;
            s.remove();
            reject(apiError('NETWORK'));
          };
          document.head.appendChild(s);
        });
      }
      return gisReady;
    }

    async function request(options) {
      var res, body;
      var controller = new AbortController();
      var timer = setTimeout(function () { controller.abort(); }, 45000);
      try {
        res = await fetch(cfg.WEB_APP_URL, Object.assign({ redirect: 'follow', signal: controller.signal }, options));
        body = await res.json();
      } catch (e) {
        throw apiError('NETWORK');
      } finally {
        clearTimeout(timer);
      }
      if (!body.ok) throw apiError(body.error.code, body.error.details);
      return body.data;
    }

    return {
      isMock: false,
      load: function () { return request({ method: 'GET' }); },
      call: async function (action, payload) {
        if (!token) throw apiError('TOKEN_EXPIRED');
        var exp = 0;
        try { exp = decode(token).exp * 1000; } catch (e) { /* treated as expired */ }
        if (exp < Date.now() + 5000) throw apiError('TOKEN_EXPIRED');
        return request({
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: action, idToken: token, payload: payload || {} }),
        });
      },
      getSession: function () { return !!token; },
      /** True if a call can go out now, without asking the user to sign in first. */
      canCall: function () {
        try { return !!token && decode(token).exp * 1000 > Date.now() + 60000; } catch (e) { return false; }
      },
      /** The token stopped working. Keeps the hint, so silent renewal stays possible. */
      dropToken: function () { token = null; },
      signOut: function () {
        token = null;
        hint(false);
        if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
      },
      trySilent: async function (onSignedIn) {
        if (!hint()) return;
        try {
          await loadGis();
        } catch (e) {
          return; // viewing works without Google
        }
        onCredential = onSignedIn;
        google.accounts.id.prompt();
      },
      renderSignIn: async function (el, onSignedIn) {
        onCredential = onSignedIn;
        await loadGis();
        el.replaceChildren();
        google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', shape: 'pill', locale: 'he' });
        // Silent renewal where the browser allows it; the button stays as the fallback.
        google.accounts.id.prompt();
      },
    };
  }

  function parseCsv(text) {
    var rows = [], row = [], cell = '', quoted = false;
    text = text.replace(/^\uFEFF/, '');
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        rows.push(row); row = [];
      } else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  function createMock() {
    // Stand-in for the server's SHA-256. The mock only needs "changes when the row changes".
    function hash(s) {
      var a = 0x811c9dc5, b = 0x01000193;
      for (var i = 0; i < s.length; i++) {
        a = Math.imul(a ^ s.charCodeAt(i), 0x01000193);
        b = Math.imul(b ^ s.charCodeAt(i), 0x5bd1e995);
      }
      return ((a >>> 0).toString(36) + (b >>> 0).toString(36) + '000000000000').slice(0, 12);
    }
    var state = null;
    var log = [];
    var tbr = ((window.CONFIG && window.CONFIG.MOCK_TBR) || []).map(function (x, i) {
      return Object.assign({ id: 'seed' + i, addedAt: '2026-01-01T00:00:00.000Z', status: 'active', author: '', series: '', volume: '', note: '' }, x);
    });
    window.__mockTbr = tbr; // lets the browser tests change the list "from outside"
    var findings = [];
    var tbrLive = function () { return { items: tbr.filter(function (x) { return !x.deleted; }).map(function (x) { return Object.assign({}, x); }) }; };
    var tbrHasActive = function (title, author, skipId) {
      var key = Logic.normalize(title) + '|' + Logic.normalize(author);
      return tbr.some(function (x) { return !x.deleted && x.id !== skipId && x.status === 'active' && Logic.normalize(x.title) + '|' + Logic.normalize(x.author) === key; });
    };
    var seriesStatus = {}; // normalized series name -> { name, status }
    var unread = null; // ids this mock editor has not marked as read (the real server keeps them in the sheet)
    var session = null; // 'editor' | 'viewer' | null
    var users = {
      editor: { email: 'editor@mock.local', name: 'ניר', isEditor: true },
      viewer: { email: 'viewer@mock.local', name: 'אורח', isEditor: false },
    };

    async function ensure() {
      if (state) return;
      var res = await fetch('dev/seed.csv');
      if (!res.ok) throw apiError('NO_SEED');
      var rows = parseCsv(await res.text()).slice(1).filter(function (r) { return r.join('').trim(); });
      var books = rows.map(function (r) {
        return {
          id: crypto.randomUUID(), title: r[0].trim(), author: r[1].trim(), genre: r[2].trim(), location: r[3].trim(),
          series: '', volume: '', isbn: '', lentTo: '', lentDate: '', deleted: false, deletedBy: '', deletedAt: '',
        };
      });
      var uniq = function (k) { return Array.from(new Set(books.map(function (b) { return b[k]; }))); };
      state = { books: books, locations: uniq('location'), genres: uniq('genre') };
      // Everything that exists at start is read. MOCK_UNREAD (tests, screenshots) makes the first N books new.
      unread = new Set(books.slice(0, Number(cfg.MOCK_UNREAD) || 0).map(function (b) { return b.id; }));
    }

    var pause = function () { return new Promise(function (r) { setTimeout(r, Number(cfg.MOCK_DELAY) || 120); }); };

    return {
      isMock: true,
      load: async function () {
        await ensure();
        return Core.snapshot(state, hash);
      },
      call: async function (action, payload) {
        await ensure();
        await pause();
        if (!session) throw apiError('TOKEN_EXPIRED');
        var user = users[session];
        if (action === 'whoami') return user;
        if (!user.isEditor) throw apiError('NOT_EDITOR');
        if (action === 'listDeleted') {
          return Core.deletedBooks(state).map(function (b) {
            if (b.deletedBy === user.email) b.deletedBy = user.name;
            return b;
          });
        }
        if (action === 'getReadMarks') return { unread: Array.from(unread) };
        if (action === 'markRead') {
          if (payload && payload.all === true) unread.clear();
          else if (payload && Array.isArray(payload.ids)) payload.ids.forEach(function (id) { unread.delete(id); });
          else throw apiError('VALIDATION');
          return { unread: Array.from(unread) };
        }
        if (action === 'listTbr' || action === 'listDeletedTbr') {
          var wantGone = action === 'listDeletedTbr';
          return { items: tbr.filter(function (x) { return !!x.deleted === wantGone; }).map(function (x) { return Object.assign({}, x); }) };
        }
        if (action === 'saveTbr') {
          var tp = payload || {};
          var clean = function (v, max, req) {
            if (v === undefined || v === null) v = '';
            if (typeof v !== 'string') throw apiError('VALIDATION');
            v = v.replace(/\s+/g, ' ').trim();
            if (v.length > max || (req && !v)) throw apiError('VALIDATION');
            return v;
          };
          var tf = { title: clean(tp.title, 300, true), author: clean(tp.author, 300), series: clean(tp.series, 300), volume: clean(tp.volume, 50), note: clean(tp.note, 500) };
          if (tf.volume && !tf.series) throw apiError('VALIDATION');
          var cur = tbr.filter(function (x) { return x.id === tp.id; })[0];
          if (tp.create !== true) {
            if (!cur) throw apiError('NOT_FOUND');
            Object.assign(cur, tf);
          } else if (!cur) {
            if (tbrHasActive(tf.title, tf.author, '')) throw apiError('DUPLICATE');
            tbr.push(Object.assign({ id: tp.id, addedAt: new Date().toISOString(), addedBy: user.name, status: 'active' }, tf));
          }
          return tbrLive();
        }
        if (action === 'setTbrStatus') {
          var ti = tbr.filter(function (x) { return x.id === (payload && payload.id); })[0];
          if (!payload || ['active', 'bought'].indexOf(payload.status) === -1) throw apiError('VALIDATION');
          if (!ti) throw apiError('NOT_FOUND');
          ti.status = payload.status;
          return tbrLive();
        }
        if (action === 'deleteTbr') {
          var di = tbr.filter(function (x) { return x.id === (payload && payload.id); })[0];
          if (di && !di.deleted) { di.deleted = true; di.deletedBy = user.name; di.deletedAt = new Date().toISOString(); }
          return tbrLive();
        }
        if (action === 'restoreTbr') {
          var ri = tbr.filter(function (x) { return x.id === (payload && payload.id) && x.deleted; })[0];
          if (!ri) throw apiError('NOT_FOUND');
          if (ri.status === 'active' && tbrHasActive(ri.title, ri.author, ri.id)) throw apiError('DUPLICATE');
          delete ri.deleted; delete ri.deletedBy; delete ri.deletedAt;
          return tbrLive();
        }
        if (action === 'purgeTbr') {
          var pi = tbr.findIndex(function (x) { return x.id === (payload && payload.id); });
          if (pi >= 0) {
            if (!tbr[pi].deleted) throw apiError('VALIDATION');
            tbr.splice(pi, 1);
          }
          return { ok: true };
        }
        if (action === 'listFindings') {
          return { items: findings.filter(function (x) { return !payload || !payload.kind || x.kind === payload.kind; }).map(function (x) { return Object.assign({}, x); }) };
        }
        if (action === 'setFinding') {
          var fp = payload || {};
          if (['missing', 'future', 'recommend', 'related'].indexOf(fp.kind) === -1 || typeof fp.key !== 'string' || !fp.key.trim() ||
              ['', 'dismissed', 'tbr', 'new'].indexOf(fp.status) === -1) throw apiError('VALIDATION');
          var prev = findings.filter(function (x) { return x.kind === fp.kind && x.key === fp.key; })[0];
          findings = findings.filter(function (x) { return !(x.kind === fp.kind && x.key === fp.key); });
          if (fp.status) findings.push({ kind: fp.kind, key: fp.key, label: String(fp.label || ''), status: fp.status, by: user.name, at: new Date().toISOString(), details: prev ? prev.details : null });
          return { items: findings.filter(function (x) { return x.kind === fp.kind; }) };
        }
        if (action === 'findByAuthor') {
          // Stand-in for the Google Books search by author. MOCK_AUTHORS: { "author": [{ title, authors, language, published, link }] }.
          var fa = payload && typeof payload.author === 'string' ? payload.author.trim() : '';
          if (!fa) throw apiError('VALIDATION');
          if (cfg.MOCK_NOKEY) throw apiError('NO_KEY');
          var atable = cfg.MOCK_AUTHORS || {}, ahit = [];
          Object.keys(atable).forEach(function (k) { if (Logic.normalize(k) === Logic.normalize(fa)) ahit = atable[k]; });
          return { items: ahit.map(function (x) { return Object.assign({ subtitle: '', language: 'he', published: '', link: '' }, x); }) };
        }
        if (action === 'checkFuture') {
          // Stand-in for the Google Books search. MOCK_FUTURE: { "series name": { state, title, date, url } }; MOCK_NOKEY simulates a missing key.
          var cp = payload || {};
          var cvol = Logic.volumeNumber(cp.volume);
          if (typeof cp.series !== 'string' || !Logic.normalize(cp.series) || cvol === null || cvol < 1) throw apiError('VALIDATION');
          if (cfg.MOCK_NOKEY) throw apiError('NO_KEY');
          var table = cfg.MOCK_FUTURE || {}, hit = null;
          Object.keys(table).forEach(function (k) { if (Logic.normalize(k) === Logic.normalize(cp.series)) hit = table[k]; });
          var d = Object.assign({ state: 'none', title: '', date: '', url: '' }, hit || {}, { source: 'google-books', checked: new Date().toISOString().slice(0, 10) });
          var ckey = Logic.missingKey(cp.series, String(cvol));
          findings = findings.filter(function (x) { return !(x.kind === 'future' && x.key === ckey); });
          var item = { kind: 'future', key: ckey, label: cp.series + ', כרך ' + cvol, status: 'new', by: user.name, at: new Date().toISOString(), details: d };
          findings.push(item);
          return { item: Object.assign({}, item) };
        }
        if (action === 'getSeriesStatus') return { status: Object.keys(seriesStatus).map(function (k) { return seriesStatus[k]; }) };
        if (action === 'setSeriesStatus') {
          var sname = payload && typeof payload.name === 'string' ? payload.name.replace(/\s+/g, ' ').trim() : '';
          if (!Logic.normalize(sname) || ['open', 'done', ''].indexOf(payload.status) === -1) throw apiError('VALIDATION');
          if (payload.status) seriesStatus[Logic.normalize(sname)] = { name: sname, status: payload.status };
          else delete seriesStatus[Logic.normalize(sname)];
          return { status: Object.keys(seriesStatus).map(function (k) { return seriesStatus[k]; }) };
        }
        if (action === 'getLog') {
          return log.slice(-200).reverse().map(function (e) { return Object.assign({ name: user.name }, e); });
        }
        var out = Core.run(state, action, JSON.parse(JSON.stringify(payload || {})), {
          email: user.email, now: new Date().toISOString(), uuid: function () { return crypto.randomUUID(); }, hash: hash,
        });
        state = Core.apply(state, out);
        if (action === 'renameSeries') {
          var from = Logic.normalize(payload.name), to = String(payload.newName).replace(/\s+/g, ' ').trim();
          var old = seriesStatus[from];
          if (old) {
            var target = seriesStatus[Logic.normalize(to)];
            delete seriesStatus[from];
            seriesStatus[Logic.normalize(to)] = { name: to, status: (target && target.status === 'done') || old.status === 'done' ? 'done' : old.status };
          }
          var fromP = from + '|', toP = Logic.normalize(to) + '|';
          if (fromP !== toP) {
            findings.slice().forEach(function (f) {
              if (f.kind !== 'missing' || f.key.indexOf(fromP) !== 0) return;
              var vol = f.key.slice(fromP.length), nk = toP + vol;
              findings = findings.filter(function (x) { return x !== f; });
              if (!findings.some(function (x) { return x.kind === 'missing' && x.key === nk; })) findings.push(Object.assign({}, f, { key: nk, label: to + ', כרך ' + vol }));
            });
          }
        }
        out.inserts.forEach(function (b) { unread.add(b.id); });
        out.removes.forEach(function (id) { unread.delete(id); });
        log = log.concat(out.logs);
        return Core.snapshot(state, hash);
      },
      getSession: function () { return !!session; },
      canCall: function () { return !!session; },
      dropToken: function () { session = null; },
      signOut: function () { session = null; },
      trySilent: async function () {},
      expire: function () { session = null; },
      renderSignIn: async function (el, onSignedIn) {
        el.replaceChildren();
        [['editor', 'כניסה כעורך (פיתוח)'], ['viewer', 'כניסה כצופה (פיתוח)']].forEach(function (o) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'btn-secondary text-sm mx-1';
          b.dataset.mockUser = o[0];
          b.textContent = o[1];
          b.onclick = function () { session = o[0]; onSignedIn(); };
          el.appendChild(b);
        });
      },
    };
  }

  window.api = cfg.USE_MOCK ? createMock() : createRemote();
})();
