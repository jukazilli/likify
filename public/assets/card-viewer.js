(function () {
  var WALLET_KEY = 'likify_wallet_saved_v1';

  function readSaved() {
    try {
      var raw = window.localStorage.getItem(WALLET_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_err) {
      return [];
    }
  }

  function writeSaved(items) {
    try {
      window.localStorage.setItem(WALLET_KEY, JSON.stringify(items.slice(0, 100)));
      return true;
    } catch (_err) {
      return false;
    }
  }

  function showNotice(msg, isLink) {
    var box = document.getElementById('card-notice');
    if (!box) return;
    box.hidden = false;
    box.textContent = '';
    var span = document.createElement('span');
    span.textContent = msg + ' ';
    box.appendChild(span);
    if (isLink) {
      var link = document.createElement('a');
      link.href = '/carteira';
      link.textContent = 'Abrir minha Carteira';
      link.style.fontWeight = '600';
      link.style.color = 'inherit';
      link.style.textDecoration = 'underline';
      box.appendChild(link);
    }
  }

  // 1. 3D card flip toggle
  var flipper = document.getElementById('card-flipper');
  var flipButtons = document.querySelectorAll('[data-flip-card]');
  flipButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (!flipper) return;
      var next = !flipper.classList.contains('is-flipped');
      flipper.classList.toggle('is-flipped', next);
      flipButtons.forEach(function (b) {
        b.setAttribute('aria-pressed', next ? 'true' : 'false');
      });
    });
  });

  // 2. Subtle 3D sheen/tilt ONLY on fine pointer + motion allowed (never hijacks mobile touch scroll)
  var scene = document.querySelector('.scene3d');
  var canTilt =
    scene &&
    window.matchMedia &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
    window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
  if (canTilt && flipper) {
    scene.addEventListener('pointermove', function (e) {
      if (flipper.classList.contains('is-flipped')) return;
      var rect = scene.getBoundingClientRect();
      var px = (e.clientX - rect.left) / rect.width;
      var py = (e.clientY - rect.top) / rect.height;
      var ry = (px - 0.5) * 14;
      var rx = (0.5 - py) * 12;
      flipper.style.setProperty('--rx', rx.toFixed(2) + 'deg');
      flipper.style.setProperty('--ry', ry.toFixed(2) + 'deg');
      flipper.style.setProperty('--gx', (px * 100).toFixed(1) + '%');
      flipper.style.setProperty('--gy', (py * 100).toFixed(1) + '%');
    });
    scene.addEventListener('pointerleave', function () {
      flipper.style.setProperty('--rx', '0deg');
      flipper.style.setProperty('--ry', '0deg');
    });
  }

  // 3. QR share dialog (works on classic, minimal and card3d)
  var dialog = document.getElementById('qr-share-dialog');
  document.querySelectorAll('[data-open-qr]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (dialog && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
    });
  });
  document.querySelectorAll('[data-close-qr]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (dialog && dialog.open) {
        dialog.close();
      }
    });
  });

  // 4. Copy short link
  document.querySelectorAll('[data-copy-url]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var target = btn.getAttribute('data-copy-url') || window.location.href;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard
          .writeText(target)
          .then(function () {
            showNotice('Link curto copiado!', false);
          })
          .catch(function () {
            showNotice('Copie manualmente: ' + target, false);
          });
      } else {
        showNotice('Copie manualmente: ' + target, false);
      }
    });
  });

  // 5. Save card to Likify PWA Wallet (fluxo A -> B)
  var saveBtn = document.querySelector('[data-save-wallet]');
  if (saveBtn) {
    var pubId = saveBtn.getAttribute('data-public-id') || '';
    var already = readSaved().some(function (item) {
      return item && item.publicId === pubId;
    });
    if (already) {
      saveBtn.textContent = 'Salvo na Carteira';
    }
    saveBtn.addEventListener('click', function () {
      var entry = {
        publicId: pubId,
        name: saveBtn.getAttribute('data-name') || 'Contato',
        job: saveBtn.getAttribute('data-job') || '',
        company: saveBtn.getAttribute('data-company') || '',
        phone: saveBtn.getAttribute('data-phone') || '',
        email: saveBtn.getAttribute('data-email') || '',
        theme: saveBtn.getAttribute('data-theme') || 'light',
        layout: saveBtn.getAttribute('data-layout') || 'classic',
        coverPreset: saveBtn.getAttribute('data-cover-preset') || '',
        url: saveBtn.getAttribute('data-url') || window.location.href,
        savedAt: new Date().toISOString(),
      };
      var items = readSaved().filter(function (item) {
        return item && item.publicId !== entry.publicId;
      });
      items.unshift(entry);
      if (writeSaved(items)) {
        saveBtn.textContent = 'Salvo na Carteira';
        showNotice('Cartão salvo na sua Carteira Likify!', true);
      } else {
        showNotice('Não foi possível salvar localmente neste navegador.', false);
      }
    });
  }
})();
