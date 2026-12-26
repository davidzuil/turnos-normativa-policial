/* Registro del service worker + aviso de instalación en iPhone. */
(function () {
  'use strict';
  var esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var instalada = window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches;

  function aviso(texto, cerrable) {
    var el = document.getElementById('pwaAviso');
    if (!el) return;
    el.innerHTML = texto + (cerrable
      ? ' <button id="pwaCerrar" aria-label="Cerrar aviso">✕</button>' : '');
    el.hidden = false;
    var btn = document.getElementById('pwaCerrar');
    if (btn) btn.onclick = function () {
      el.hidden = true;
      try { localStorage.setItem('pwaAvisoInstalacionCerrado', '1'); } catch (e) {}
    };
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').then(function (reg) {
        reg.update();
        return navigator.serviceWorker.ready;
      }).then(function () {
        var yaAvisado = false;
        try { yaAvisado = localStorage.getItem('pwaListaSinConexion') === '1'; } catch (e) {}
        if (!yaAvisado) {
          try { localStorage.setItem('pwaListaSinConexion', '1'); } catch (e) {}
          if (esIOS && !instalada) {
            aviso('✅ Normativa descargada: ya puedes consultarla sin conexión. ' +
              'Para instalarla en tu iPhone: toca <b>Compartir</b> en Safari y ' +
              'después <b>«Añadir a pantalla de inicio»</b>.', true);
            return;
          }
          aviso('✅ Lista para usar sin conexión.', true);
          setTimeout(function () {
            var el = document.getElementById('pwaAviso');
            if (el) el.hidden = true;
          }, 6000);
        } else if (esIOS && !instalada) {
          var cerrado = false;
          try { cerrado = localStorage.getItem('pwaAvisoInstalacionCerrado') === '1'; } catch (e) {}
          if (!cerrado) {
            aviso('📲 Instálala en tu iPhone: toca <b>Compartir</b> en Safari y ' +
              'después <b>«Añadir a pantalla de inicio»</b>.', true);
          }
        }
      }).catch(function () {
        aviso('⚠️ No se ha podido preparar el uso sin conexión. ' +
          'Abre esta página una vez con conexión a internet.', true);
      });
    });
  } else if (esIOS && !instalada) {
    aviso('📲 Instálala en tu iPhone: toca <b>Compartir</b> en Safari y ' +
      'después <b>«Añadir a pantalla de inicio»</b>.', true);
  }
})();
