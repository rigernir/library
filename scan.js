/**
 * Camera barcode scanning (html5-qrcode, loaded on first use) and ISBN metadata lookup.
 */
(function () {
  'use strict';
  var LIB_URL = 'https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js';
  var LIB_SRI = 'sha384-c9d8RFSL+u3exBOJ4Yp3HUJXS4znl9f+z66d1y54ig+ea249SpqR+w1wyvXz/lk+';
  var libReady = null;
  // The previous scan's camera shutting down. Can take seconds on Android.
  var releasing = Promise.resolve();

  function loadLib() {
    if (!libReady) {
      libReady = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.integrity = LIB_SRI;
        s.crossOrigin = 'anonymous';
        s.src = LIB_URL;
        s.onload = resolve;
        s.onerror = function () {
          libReady = null;
          s.remove();
          reject(new Error('NETWORK'));
        };
        document.head.appendChild(s);
      });
    }
    return libReady;
  }

  /** Opens the camera dialog. Resolves with a 13-digit barcode (ISBN or product barcode), or null if the user closed it. */
  function scan() {
    var dialog = document.getElementById('scanDialog');
    var status = document.getElementById('scanStatus');
    return new Promise(function (resolve) {
      var scanner = null, started = null, result = null;

      async function cleanup() {
        dialog.removeEventListener('close', cleanup);
        var released;
        releasing = new Promise(function (r) { released = r; });
        // Hand over the result first: the caller must not wait for the camera to shut down.
        resolve(result);
        try {
          await started;
          if (scanner && scanner.isScanning) await scanner.stop();
          if (scanner) scanner.clear();
        } catch (e) { /* camera never started */ }
        released();
      }
      dialog.addEventListener('close', cleanup);
      status.textContent = 'מפעיל מצלמה...';
      dialog.showModal();

      started = (async function () {
        try {
          await loadLib();
          await releasing;
          if (!dialog.open) return;
          scanner = new Html5Qrcode('scanView', {
            formatsToSupport: [Html5QrcodeSupportedFormats.EAN_13],
            verbose: false,
            experimentalFeatures: { useBarCodeDetectorIfSupported: true },
          });
          await scanner.start(
            { facingMode: 'environment' },
            { fps: 10, qrbox: function (w, h) { return { width: Math.floor(w * 0.85), height: Math.floor(Math.min(h * 0.6, w * 0.5)) }; } },
            function (text) {
              if (result) return;
              // A misread: the check digit does not add up. Keep scanning.
              if (!Logic.isEan13(text)) return;
              result = text;
              if (navigator.vibrate) navigator.vibrate(80);
              // Deferred: stopping the scanner from inside its own callback is unreliable.
              setTimeout(function () { dialog.close(); }, 0);
            }
          );
          status.textContent = 'כוונו את המצלמה אל הברקוד שבגב הספר';
        } catch (err) {
          var msg = String((err && (err.name || err.message)) || err);
          if (/NotAllowed|Permission/i.test(msg)) status.textContent = 'אין הרשאה למצלמה. אפשרו גישה למצלמה בהגדרות הדפדפן.';
          else if (/NETWORK/.test(msg)) status.textContent = 'לא הצלחנו לטעון את הסורק. בדקו את החיבור לאינטרנט.';
          else status.textContent = 'לא הצלחנו להפעיל את המצלמה. אפשר להקליד את הפרטים ידנית.';
        }
      })();
    });
  }

  async function fetchJson(url) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 7000);
    try {
      var res = await fetch(url, { signal: controller.signal });
      return res.ok ? await res.json() : null;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Resolves with { title, author } or null. Never throws. */
  async function lookup(isbn) {
    // Product barcodes are not in the book databases.
    if (!Logic.isIsbn13(isbn)) return null;
    var q = encodeURIComponent(isbn);
    var g = await fetchJson('https://www.googleapis.com/books/v1/volumes?q=isbn:' + q);
    var info = g && g.items && g.items[0] && g.items[0].volumeInfo;
    if (info && info.title) return { title: String(info.title), author: (info.authors || []).join(', ') };

    var key = 'ISBN:' + isbn;
    var o = await fetchJson('https://openlibrary.org/api/books?format=json&jscmd=data&bibkeys=' + encodeURIComponent(key));
    var b = o && o[key];
    if (b && b.title) {
      return { title: String(b.title), author: (b.authors || []).map(function (a) { return a.name; }).join(', ') };
    }
    return null;
  }

  window.Scanner = { scan: scan, lookup: lookup };
})();
