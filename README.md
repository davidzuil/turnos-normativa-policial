# GitHub Pages — Turnos y Normativa Policial (listo, sin publicar)

Esta carpeta es el contenido completo a subir a un repositorio público de
GitHub para alojar, gratis y con HTTPS estable:

- `privacidad.html` — política de privacidad (David Zuil,
  david.zuil.pl@gmail.com). Es la URL que pide Google Play.
- `manifiesto.json` + `normativa-v2.json.gz` — actualización de normativa
  en segundo plano (la app solo descarga el paquete si cambia; hash
  SHA-256 verificado, 119.682 bytes, normativa v2).
- `index.html` — portada mínima con enlace a la privacidad.
- `.nojekyll` — para que GitHub sirva los ficheros tal cual.

**Nada de esto está publicado todavía.** La URL del manifiesto en la app
(`URL_MANIFIESTO_NORMATIVA` en `www/app.js`) sigue vacía a propósito.

## Pasos para publicarlo (David, ~10 minutos)

1. Crea una cuenta gratuita en github.com (si no la tienes).
2. Crea un repositorio **público**, p. ej. `turnos-y-normativa-policial`.
   No subas nunca la clave de firma ni contraseñas a este repositorio.
3. Sube **el contenido de esta carpeta** (`github-pages/`) a la raíz del
   repositorio: `index.html`, `privacidad.html`, `manifiesto.json`,
   `normativa-v2.json.gz` y `.nojekyll` (en la web de GitHub:
   «Add file → Upload files»).
4. En el repositorio: **Settings → Pages → Build and deployment →
   Deploy from a branch → Branch: `main` / (root) → Save**.
5. Espera 1-2 minutos. Tus URL quedarán así (sustituye `<usuario>`):
   - Privacidad: `https://<usuario>.github.io/turnos-y-normativa-policial/privacidad.html`
   - Manifiesto: `https://<usuario>.github.io/turnos-y-normativa-policial/manifiesto.json`
6. Comprueba en el navegador que ambas abren. La de privacidad es la que
   se pega en Play Console (Ficha y Seguridad de los datos).
7. **Activar la actualización de normativa en la app**: pega la URL del
   manifiesto en `URL_MANIFIESTO_NORMATIVA` (`www/app.js`, único punto),
   sube `versionCode`/`versionName` y genera el siguiente AAB firmado
   con la clave definitiva. Hasta entonces la app funciona igual, pero
   la ficha de Play no debe prometer actualizaciones automáticas.
   (Si me pasas tu usuario de GitHub, te lo dejo activado y recompilado.)

## Publicar una normativa nueva en el futuro

1. Actualiza `www/data.js` con la normativa auditada contra el BOE.
2. `python3 generar-paquete-normativa.py <versión+1> <fecha-iso>`
3. Copia el `normativa-v<N>.json.gz` nuevo y el `manifiesto.json`
   actualizado a esta carpeta y súbelos al repositorio, **el manifiesto
   el último**. Las apps instaladas lo detectan en su comprobación
   diaria y solo descargan si cambió. No hace falta nueva versión en Play.
