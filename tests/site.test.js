const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Writable } = require('node:stream');

const ROOT_DIR = path.resolve(__dirname, '..');
const SITE_DIR = path.join(ROOT_DIR, 'sitio_web');
const HTML_PAGES = ['index.html', 'tienda.html', 'nosotros.html', 'contacto.html'];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

function readSiteFile(relativePath) {
  return fs.readFileSync(path.join(SITE_DIR, relativePath), 'utf8');
}

function isExternalOrSpecialRef(ref) {
  return (
    ref.startsWith('http://') ||
    ref.startsWith('https://') ||
    ref.startsWith('mailto:') ||
    ref.startsWith('tel:') ||
    ref.startsWith('#') ||
    ref.startsWith('data:')
  );
}

function resolveStaticRoute(baseDir, requestPath) {
  const cleanUrl = decodeURIComponent(requestPath.split('?')[0].split('#')[0]);
  const relPath = cleanUrl === '/' ? '/index.html' : cleanUrl;
  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(baseDir, safePath);

  if (!fullPath.startsWith(baseDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return { status: 404, contentType: 'text/plain; charset=utf-8', fullPath: null };
  }

  const ext = path.extname(fullPath).toLowerCase();
  return {
    status: 200,
    contentType: MIME_TYPES[ext] || 'application/octet-stream',
    fullPath
  };
}

function simulateStaticRequest(baseDir, requestPath) {
  return new Promise((resolve, reject) => {
    const result = resolveStaticRoute(baseDir, requestPath);
    if (result.status !== 200 || !result.fullPath) {
      resolve({ status: result.status, contentType: result.contentType, size: 0 });
      return;
    }

    let size = 0;
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        size += chunk.length;
        callback();
      }
    });

    sink.on('finish', () => {
      resolve({ status: result.status, contentType: result.contentType, size });
    });
    sink.on('error', reject);

    const stream = fs.createReadStream(result.fullPath);
    stream.on('error', reject);
    stream.pipe(sink);
  });
}

describe('Hakigames - Validación de estructura y configuración', () => {
  it('tiene netlify.toml configurado apuntando a sitio_web sin build command', () => {
    const netlifyPath = path.join(ROOT_DIR, 'netlify.toml');
    assert.ok(fs.existsSync(netlifyPath), 'Falta netlify.toml en la raíz');

    const toml = fs.readFileSync(netlifyPath, 'utf8');
    assert.match(toml, /publish\s*=\s*"sitio_web"/, 'publish debe ser "sitio_web"');
    assert.match(toml, /command\s*=\s*""/, 'command debe estar vacío para sitio estático');
  });

  it('contiene todas las páginas HTML, CSS y JS requeridas', () => {
    for (const page of HTML_PAGES) {
      assert.ok(fs.existsSync(path.join(SITE_DIR, page)), `Falta la página ${page}`);
    }
    assert.ok(fs.existsSync(path.join(SITE_DIR, 'css', 'style.css')), 'Falta css/style.css');
    assert.ok(fs.existsSync(path.join(SITE_DIR, 'js', 'main.js')), 'Falta js/main.js');
  });
});

describe('Hakigames - Integridad HTML5, enlaces e imágenes', () => {
  for (const page of HTML_PAGES) {
    it(`${page} tiene estructura semántica válida y todos sus enlaces locales existen`, () => {
      const html = readSiteFile(page);

      assert.match(html, /^<!DOCTYPE html>/i, `${page} debe iniciar con <!DOCTYPE html>`);
      assert.match(html, /<html\s+lang="es">/i, `${page} debe declarar lang="es"`);
      assert.match(html, /<title>.+<\/title>/i, `${page} debe tener <title>`);
      assert.match(html, /<header[\s>]/i, `${page} debe incluir <header>`);
      assert.match(html, /<nav[\s>]/i, `${page} debe incluir <nav>`);
      assert.match(html, /<main[\s>]/i, `${page} debe incluir <main>`);
      assert.match(html, /<footer[\s>]/i, `${page} debe incluir <footer>`);
      assert.match(html, /href="css\/style\.css"/, `${page} debe enlazar css/style.css`);
      assert.match(html, /src="js\/main\.js"/, `${page} debe enlazar js/main.js`);

      const imgTags = html.match(/<img\b[^>]*>/gi) || [];
      for (const tag of imgTags) {
        assert.doesNotMatch(tag, /\bsrc=""/i, `${page} contiene una imagen con src vacío: ${tag}`);
        assert.match(tag, /\balt="[^"]+"/i, `${page} contiene una imagen sin atributo alt válido: ${tag}`);
      }

      // Verificar que no haya IDs duplicados ni etiquetas sin cerrar
      const ids = new Set();
      for (const idMatch of html.matchAll(/\bid="([^"]+)"/g)) {
        const idVal = idMatch[1];
        assert.ok(!ids.has(idVal), `ID duplicado "${idVal}" en ${page}`);
        ids.add(idVal);
      }

      const voidTags = new Set(['meta', 'link', 'img', 'input', 'br', 'hr', 'source', 'track', 'wbr', 'area', 'base', 'col', 'embed', 'param']);
      const tagStack = [];
      const cleanHtml = html.replace(/<!--[\s\S]*?-->/g, '');
      for (const tagMatch of cleanHtml.matchAll(/<(\/?)([a-zA-Z0-9-]+)([^>]*)>/g)) {
        const [, isClosing, tagName, attrs] = tagMatch;
        if (tagName.toLowerCase() === '!doctype') continue;
        if (!isClosing && !voidTags.has(tagName.toLowerCase()) && !attrs.trim().endsWith('/')) {
          tagStack.push(tagName);
        } else if (isClosing) {
          const lastOpen = tagStack.pop();
          assert.equal(lastOpen, tagName, `Etiqueta desbalanceada en ${page}: esperaba </${lastOpen}> pero encontró </${tagName}>`);
        }
      }
      assert.equal(tagStack.length, 0, `Etiquetas sin cerrar en ${page}: ${tagStack.join(', ')}`);

      // Verificar que todos los href y src locales apunten a archivos existentes
      const attrRegex = /\b(?:href|src)="([^"]+)"/gi;
      let match;
      while ((match = attrRegex.exec(html)) !== null) {
        const ref = match[1].split('#')[0].split('?')[0];
        if (!ref || isExternalOrSpecialRef(ref)) continue;

        const targetPath = path.join(SITE_DIR, ref);
        assert.ok(
          fs.existsSync(targetPath),
          `Enlace o recurso roto en ${page}: "${ref}" no existe en sitio_web/`
        );
      }
    });
  }
});

describe('Hakigames - Validación funcional de secciones e IDs JS', () => {
  it('tienda.html incluye ofertas con skin, pases de batalla, filtros y al menos 16 juegos', () => {
    const tienda = readSiteFile('tienda.html');

    const bundleMatches = tienda.match(/class="bundle-card"/g) || [];
    const passMatches = tienda.match(/class="pass-card"/g) || [];
    const gameMatches = tienda.match(/class="game-card"/g) || [];

    assert.ok(bundleMatches.length >= 4, 'Debe haber al menos 4 ofertas especiales con skin');
    assert.ok(passMatches.length >= 5, 'Debe haber al menos 5 pases de batalla activos');
    assert.ok(gameMatches.length >= 16, 'Debe haber al menos 16 juegos en el catálogo');

    for (const filter of ['all', 'mobile', 'pc', 'console', 'giftcards']) {
      assert.ok(
        tienda.includes(`data-filter="${filter}"`),
        `Falta el botón de filtro "${filter}" en tienda.html`
      );
    }
  });

  it('nosotros.html incluye los 4 miembros del equipo, sus fotos y el modal lightbox', () => {
    const nosotros = readSiteFile('nosotros.html');
    for (const member of ['Criswalt', 'Joshua', 'Luis', 'Gabo']) {
      assert.ok(nosotros.includes(member), `Falta el miembro ${member} en nosotros.html`);
    }
    assert.ok(nosotros.includes('id="avatarModal"'), 'Falta #avatarModal en nosotros.html');
  });

  it('contacto.html incluye el formulario de soporte y acordeón FAQ', () => {
    const contacto = readSiteFile('contacto.html');
    assert.ok(contacto.includes('id="supportForm"'), 'Falta #supportForm en contacto.html');
    assert.ok(contacto.includes('class="faq-item'), 'Falta .faq-item en contacto.html');
  });

  it('todos los IDs usados por js/main.js existen en las páginas HTML correspondientes', () => {
    const mainJs = readSiteFile(path.join('js', 'main.js'));
    const allHtml = HTML_PAGES.map(readSiteFile).join('\n');

    const idRegex = /getElementById\(['"]([^'"]+)['"]\)/g;
    let match;
    while ((match = idRegex.exec(mainJs)) !== null) {
      const id = match[1];
      assert.ok(
        allHtml.includes(`id="${id}"`),
        `js/main.js busca id="${id}" pero no aparece en ninguna página HTML`
      );
    }
  });
});

describe('Hakigames - Simulación de despacho estático (estilo Netlify)', () => {
  it('resuelve y lee todas las rutas válidas con estado 200 y MIME correcto', async () => {
    const expectedRoutes = [
      ['/', 'text/html; charset=utf-8'],
      ['/index.html', 'text/html; charset=utf-8'],
      ['/tienda.html', 'text/html; charset=utf-8'],
      ['/nosotros.html', 'text/html; charset=utf-8'],
      ['/contacto.html', 'text/html; charset=utf-8'],
      ['/css/style.css', 'text/css; charset=utf-8'],
      ['/js/main.js', 'application/javascript; charset=utf-8'],
      ['/images/criswalt_ceo.jpg', 'image/jpeg'],
      ['/images/joshua_operaciones.jpg', 'image/jpeg'],
      ['/images/luis_soporte.jpg', 'image/jpeg'],
      ['/images/faker_team.jpg', 'image/jpeg'],
      ['/images/html.png', 'image/png']
    ];

    for (const [route, expectedMime] of expectedRoutes) {
      const res = await simulateStaticRequest(SITE_DIR, route);
      assert.equal(res.status, 200, `La ruta ${route} devolvió ${res.status}`);
      assert.equal(res.contentType, expectedMime, `MIME incorrecto en ${route}`);
      assert.ok(res.size > 0, `El archivo servido en ${route} está vacío`);
    }
  });

  it('devuelve 404 para rutas inexistentes o intentos de path traversal', async () => {
    const missing = await simulateStaticRequest(SITE_DIR, '/no-existe.html');
    assert.equal(missing.status, 404);

    const traversal = await simulateStaticRequest(SITE_DIR, '/../../README.md');
    assert.equal(traversal.status, 404);
  });
});
