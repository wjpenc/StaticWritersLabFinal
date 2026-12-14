/* ============================================================
   engine/files.js - checking, cleaning and reading uploaded files.

   Every uploaded file goes through processUpload() before it is
   kept:
     1. size, extension, and the real file type read from its
        first bytes (a renamed program is caught here)
     2. dangerous content: macros, ActiveX, embedded programs,
        PDF scripts
     3. metadata stripping: author names, company, tracked
        changes, comments, revision IDs, template paths. This is
        what keeps submissions anonymous.
     4. text extraction, for the reading view and for screening
   Word and PowerPoint files are opened with JSZip, PDFs with
   pdf-lib and pdf.js (all three are in the vendor folder).

   The bottom of the file stages a checked file until the form
   is submitted, then stores the cleaned and original copies.
   ============================================================ */
window.WL = window.WL || {};

(function (WL) {
  'use strict';

  const JSZip = window.JSZip;
  const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream } = window.PDFLib;

  const ALLOWED = ['docx', 'pptx', 'pdf'];
  const BLOCKED = {
    doc: 'Old .doc Word files are not accepted. In Word, use File > Save As and pick .docx.',
    ppt: 'Old .ppt PowerPoint files are not accepted. Save it as .pptx first.',
    docm: 'Macro-enabled Word files (.docm) can carry programs and are never accepted.',
    pptm: 'Macro-enabled PowerPoint files (.pptm) can carry programs and are never accepted.',
    dotm: 'Macro-enabled templates (.dotm) can carry programs and are never accepted.',
    xlsm: 'Macro-enabled files can carry programs and are never accepted.'
  };
  const MAX_UNZIPPED = 250 * 1024 * 1024; // guards against "zip bombs"
  const MAX_PARTS = 3000;
  const IMAGE_RE = /\.(png|jpe?g|gif|bmp|tiff?|emf|wmf|svg|webp|heic)$/i;

  function extOf(name) {
    const m = /\.([A-Za-z0-9]+)$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  }

  // Bytes as a string, one character per byte, for searching file headers and PDF source
  function latin1(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
    return out;
  }

  function detectKind(buf) {
    if (buf.length < 4) return 'unknown';
    if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'zip';
    const start = latin1(buf.subarray(0, 1024));
    if (start.includes('%PDF-')) return start.startsWith('%PDF-') ? 'pdf' : 'pdf-offset';
    if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return 'ole';
    if (buf[0] === 0x4d && buf[1] === 0x5a) return 'exe';
    if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return 'exe';
    return 'unknown';
  }

  const KIND_NOTE = {
    ole: 'It is really an old-style Office file (.doc or .ppt) with a new name',
    exe: 'It is really a program, not a document',
    unknown: 'Its contents are not a Word, PowerPoint or PDF file',
    'pdf-offset': 'It has data hidden before the start of the PDF'
  };

  /* ---------------- XML helpers ---------------- */

  function decodeXml(s) {
    return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&amp;/g, '&');
  }

  function cleanText(s) {
    // Drop control characters except newline and tab, and tidy whitespace
    return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[ \t]+\n/g, '\n');
  }

  /* ---------------- Removing parts from an Office (zip) file ---------------- */

  // Resolve a relationship target relative to the .rels file that points at it
  function resolveTarget(relsPath, target) {
    if (target.startsWith('/')) return target.slice(1);
    const parts = relsPath.split('/').slice(0, -2); // word/_rels/x.rels -> word
    for (const p of target.split('/')) {
      if (p === '..') parts.pop();
      else if (p && p !== '.') parts.push(p);
    }
    return parts.join('/');
  }

  async function removeParts(zip, shouldRemove, removedList) {
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    const doomed = new Set(names.filter(shouldRemove));
    if (!doomed.size) return;
    for (const n of doomed) { zip.remove(n); removedList.push(n); }

    // Drop relationships that pointed at the removed parts
    for (const relsName of Object.keys(zip.files).filter((n) => n.endsWith('.rels'))) {
      const xml = await zip.file(relsName).async('string');
      const out = xml.replace(/<Relationship\b[^>]*\/>/g, (rel) => {
        const t = /Target="([^"]*)"/.exec(rel);
        const external = /TargetMode="External"/.test(rel);
        if (!t || external) return rel;
        return doomed.has(resolveTarget(relsName, decodeXml(t[1]))) ? '' : rel;
      });
      if (out !== xml) zip.file(relsName, out);
    }
    // And their entries in the content-type list
    const ct = zip.file('[Content_Types].xml');
    if (ct) {
      const xml = await ct.async('string');
      const out = xml.replace(/<Override\b[^>]*\/>/g, (o) => {
        const p = /PartName="([^"]*)"/.exec(o);
        return p && doomed.has(decodeXml(p[1]).replace(/^\//, '')) ? '' : o;
      });
      if (out !== xml) zip.file('[Content_Types].xml', out);
    }
  }

  async function rewrite(zip, name, fn) {
    const f = zip.file(name);
    if (!f) return false;
    const xml = await f.async('string');
    const out = fn(xml);
    if (out !== xml) { zip.file(name, out); return true; }
    return false;
  }

  const BLANK_CORE = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>';
  const BLANK_APP = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
    'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Writers Lab</Application></Properties>';

  // Removes everything in a .docx or .pptx that can carry a person's name.
  async function stripOffice(zip, kind) {
    const stripped = [];
    const note = (s) => { if (!stripped.includes(s)) stripped.push(s); };

    // Document properties: author, last modified by, company, manager, title, etc.
    if (zip.file('docProps/core.xml')) { zip.file('docProps/core.xml', BLANK_CORE); note('docProps/core.xml (author, last modified by, dates)'); }
    if (zip.file('docProps/app.xml')) { zip.file('docProps/app.xml', BLANK_APP); note('docProps/app.xml (company, manager, template)'); }

    const removed = [];
    await removeParts(zip, (n) =>
      n === 'docProps/custom.xml' ||
      n === 'docProps/thumbnail.jpeg' || n === 'docProps/thumbnail.wmf' || n === 'docProps/thumbnail.emf' ||
      /^customXml\//.test(n) ||
      // Word comments and the people who wrote them
      /^word\/(comments|commentsExtended|commentsIds|commentsExtensible|people)\.xml$/.test(n) ||
      // PowerPoint comments and comment authors
      /^ppt\/(commentAuthors|authors)\.xml$/.test(n) || /^ppt\/comments\//.test(n),
    removed);
    removed.forEach((n) => note(n));

    if (kind === 'docx') {
      const parts = Object.keys(zip.files).filter((n) =>
        /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(n));
      let changes = false, comments = false, rsids = false;
      for (const p of parts) {
        await rewrite(zip, p, (xml) => {
          let out = xml;
          // Accept tracked changes: keep insertions, drop deletions, drop formatting-change history
          const before = out;
          out = out.replace(/<w:del\b[^>]*\/>/g, '').replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '');
          out = out.replace(/<w:moveFrom\b[^>]*>[\s\S]*?<\/w:moveFrom>/g, '');
          out = out.replace(/<w:(ins|moveTo)\b[^>]*>/g, '').replace(/<\/w:(ins|moveTo)>/g, '');
          out = out.replace(/<w:(rPrChange|pPrChange|sectPrChange|tblPrChange|trPrChange|tcPrChange|numberingChange)\b[^>]*>[\s\S]*?<\/w:\1>/g, '');
          out = out.replace(/<w:(moveFromRangeStart|moveFromRangeEnd|moveToRangeStart|moveToRangeEnd)\b[^>]*\/>/g, '');
          if (out !== before) changes = true;
          // Comment anchors (the comments themselves were removed above)
          const b2 = out;
          out = out.replace(/<w:comment(RangeStart|RangeEnd|Reference)\b[^>]*\/>/g, '');
          if (out !== b2) comments = true;
          // Revision-session IDs can link different drafts by the same writer
          const b3 = out;
          out = out.replace(/\s+w:rsid\w*="[^"]*"/g, '');
          if (out !== b3) rsids = true;
          // Any author attribute left anywhere
          out = out.replace(/\s+w:author="[^"]*"/g, '').replace(/\s+w:initials="[^"]*"/g, '');
          return out;
        });
      }
      if (changes) note('tracked changes (accepted; editor names removed)');
      if (comments) note('comment anchors in the text');
      if (rsids) note('revision-session IDs');
      // Settings: revision-ID list, attached template path (can contain a username)
      await rewrite(zip, 'word/settings.xml', (xml) => {
        const out = xml.replace(/<w:rsids>[\s\S]*?<\/w:rsids>/g, '').replace(/<w:attachedTemplate\b[^>]*\/>/g, '');
        if (out !== xml) note('word/settings.xml (template path, revision list)');
        return out;
      });
      await rewrite(zip, 'word/_rels/settings.xml.rels', (xml) =>
        xml.replace(/<Relationship\b[^>]*attachedTemplate[^>]*\/>/g, ''));
    }
    return stripped;
  }

  /* ---------------- Text extraction ---------------- */

  function paragraphsFromWordXml(xml) {
    const paras = xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || [];
    return paras.map((p) => {
      let t = '';
      const tokens = p.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>|<w:tab\/>|<w:br\/>|<w:cr\/>/g) || [];
      for (const tok of tokens) {
        if (tok === '<w:tab/>') t += ' ';
        else if (tok === '<w:br/>' || tok === '<w:cr/>') t += '\n';
        else t += decodeXml(tok.replace(/<[^>]+>/g, ''));
      }
      return t.trim();
    }).filter(Boolean);
  }

  function paragraphsFromDrawingXml(xml) {
    const paras = xml.match(/<a:p>[\s\S]*?<\/a:p>|<a:p [\s\S]*?<\/a:p>/g) || [];
    return paras.map((p) => (p.match(/<a:t>[^<]*<\/a:t>/g) || [])
      .map((t) => decodeXml(t.replace(/<[^>]+>/g, ''))).join('').trim()).filter(Boolean);
  }

  function byNumber(a, b) {
    return parseInt(/(\d+)\.xml$/.exec(a)[1], 10) - parseInt(/(\d+)\.xml$/.exec(b)[1], 10);
  }

  async function extractOffice(zip, kind) {
    let body = [], hidden = [];
    if (kind === 'docx') {
      body = paragraphsFromWordXml(await zip.file('word/document.xml').async('string'));
      for (const n of Object.keys(zip.files).filter((x) => /^word\/(header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(x))) {
        hidden = hidden.concat(paragraphsFromWordXml(await zip.file(n).async('string')));
      }
    } else {
      const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(byNumber);
      for (const [i, n] of slides.entries()) {
        const paras = paragraphsFromDrawingXml(await zip.file(n).async('string'));
        if (paras.length) body.push('Slide ' + (i + 1) + ': ' + paras.join(' / '));
      }
      for (const n of Object.keys(zip.files).filter((x) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(x))) {
        hidden = hidden.concat(paragraphsFromDrawingXml(await zip.file(n).async('string')));
      }
    }
    return { body: body.join('\n\n'), hidden: hidden.join('\n') };
  }

  // pdf.js is large, so it is only loaded the first time someone uploads a PDF
  let pdfjsPromise = null;
  function pdfjs() {
    if (!pdfjsPromise) {
      pdfjsPromise = import(new URL('vendor/pdfjs/pdf.min.mjs', document.baseURI).href).then((lib) => {
        lib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', document.baseURI).href;
        return lib;
      });
    }
    return pdfjsPromise;
  }

  async function extractPdfText(buf) {
    const lib = await pdfjs();
    const task = lib.getDocument({ data: buf.slice(), isEvalSupported: false, disableFontFace: true, verbosity: 0 });
    const doc = await task.promise;
    const paras = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      let line = '', lastY = null, lastH = 12, current = [];
      const flushPara = () => { if (current.length) paras.push(current.join(' ').replace(/\s+/g, ' ').trim()); current = []; };
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const y = item.transform[5];
        if (lastY !== null && Math.abs(lastY - y) > lastH * 1.8) { if (line.trim()) current.push(line.trim()); line = ''; flushPara(); }
        line += item.str;
        if (item.hasEOL) { if (line.trim()) current.push(line.trim()); line = ''; }
        lastY = y; if (item.height) lastH = item.height;
      }
      if (line.trim()) current.push(line.trim());
      flushPara();
    }
    const pages = doc.numPages;
    await task.destroy();
    return { body: paras.filter(Boolean).join('\n\n'), pages };
  }

  /* ---------------- PDF checks and stripping ---------------- */

  const PDF_DANGER = [
    [/\/JavaScript\b|\/JS\b/, 'The PDF contains JavaScript'],
    [/\/Launch\b/, 'The PDF contains an action that opens another program'],
    [/\/EmbeddedFiles?\b/, 'The PDF has other files hidden inside it'],
    [/\/RichMedia\b/, 'The PDF contains embedded media that can run code'],
    [/\/XFA\b/, 'The PDF is an interactive XFA form']
  ];

  async function checkAndStripPdf(buf) {
    const raw = latin1(buf);
    for (const [re, msg] of PDF_DANGER) if (re.test(raw)) return { error: msg };

    let doc;
    try {
      doc = await PDFDocument.load(buf, { updateMetadata: false });
    } catch (e) {
      if (/encrypt/i.test(String(e && e.message))) return { error: 'The PDF is password-protected or encrypted. Save an unlocked copy and try again.' };
      return { error: 'The PDF is damaged and could not be opened.' };
    }

    // Look inside compressed object streams too, where the text search above can't
    // see. Direct (nested) dictionaries and arrays are walked as well.
    const BAD_KEYS = ['JavaScript', 'JS', 'Launch', 'EmbeddedFiles', 'EmbeddedFile', 'RichMedia', 'XFA'];
    function dangerous(obj, depth) {
      if (!obj || depth > 12) return false;
      if (obj instanceof PDFRawStream || (obj.dict instanceof PDFDict && !(obj instanceof PDFDict))) obj = obj.dict;
      if (obj instanceof PDFDict) {
        for (const k of BAD_KEYS) if (obj.has(PDFName.of(k))) return true;
        const sv = obj.get(PDFName.of('S'));
        if (sv && (sv.toString() === '/JavaScript' || sv.toString() === '/Launch')) return true;
        for (const [, v] of obj.entries()) if (dangerous(v, depth + 1)) return true;
      } else if (obj instanceof PDFArray) {
        for (let i = 0; i < obj.size(); i++) if (dangerous(obj.get(i), depth + 1)) return true;
      }
      return false;
    }
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (dangerous(obj, 0)) return { error: 'The PDF contains scripts, launch actions or embedded files' };
    }

    const stripped = [];
    // Document information: Author, Creator, Producer, Title, dates
    const info = doc.getInfoDict();
    if (info && info.keys().length) { info.keys().forEach((k) => info.delete(k)); stripped.push('Document information (Author, Creator, Title, dates)'); }
    // XMP metadata stream
    if (doc.catalog.has(PDFName.of('Metadata'))) { doc.catalog.delete(PDFName.of('Metadata')); stripped.push('XMP metadata'); }
    if (doc.catalog.has(PDFName.of('PieceInfo'))) { doc.catalog.delete(PDFName.of('PieceInfo')); stripped.push('Application data (PieceInfo)'); }
    // Annotation (comment) authors
    let annotAuthors = 0;
    for (const page of doc.getPages()) {
      const annots = page.node.lookup(PDFName.of('Annots'));
      if (!(annots instanceof PDFArray)) continue;
      for (let i = 0; i < annots.size(); i++) {
        const a = annots.lookup(i);
        if (a instanceof PDFDict && a.has(PDFName.of('T'))) { a.delete(PDFName.of('T')); annotAuthors++; }
      }
      if (page.node.has(PDFName.of('PieceInfo'))) page.node.delete(PDFName.of('PieceInfo'));
    }
    if (annotAuthors) stripped.push(annotAuthors + ' annotation author name(s)');
    // Writing a fresh file drops earlier saved versions (incremental updates) too
    const out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
    stripped.push('Earlier saved versions inside the file');
    return { buffer: out, stripped, pageCount: doc.getPageCount() };
  }

  /* ---------------- Author-name check ---------------- */

  // Looks for the uploader's own name typed into the document, including headers
  // and footers, which metadata stripping can't remove.
  function findNameInText(displayName, text) {
    if (!displayName || !text) return [];
    const words = displayName.replace(/^(mr|mrs|ms|mx|dr)\.?\s+/i, '').split(/[\s-]+/)
      .map((w) => w.replace(/[^\p{L}']/gu, '')).filter((w) => w.length >= 3);
    const hits = [];
    for (const w of words) {
      const re = new RegExp('(^|[^\\p{L}])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}])', 'iu');
      const m = re.exec(text);
      if (m) {
        const i = m.index + m[1].length;
        const start = Math.max(0, text.lastIndexOf('\n', i) + 1, i - 80);
        let end = text.indexOf('\n', i); if (end === -1 || end > i + 80) end = Math.min(text.length, i + 80);
        hits.push({ word: w, excerpt: text.slice(start, end).trim() });
      }
    }
    return hits;
  }

  /* ---------------- The whole pipeline ---------------- */

  async function processUpload({ buffer, originalName, maxBytes }) {
    const checks = [];
    const fail = (msg) => ({ ok: false, errors: [msg], checks: checks.concat([{ ok: false, label: msg }]) });

    const ext = extOf(originalName);
    if (buffer.length > maxBytes) return fail('The file is larger than ' + Math.round(maxBytes / 1048576) + ' MB.');
    checks.push({ ok: true, label: 'Within the size limit' });

    if (BLOCKED[ext]) return fail(BLOCKED[ext]);
    if (!ALLOWED.includes(ext)) return fail('Only .docx, .pptx and .pdf files are accepted' + (ext ? ' (this one is .' + ext + ')' : '') + '.');
    checks.push({ ok: true, label: 'File type accepted', detail: '.' + ext });

    const kind = detectKind(buffer);
    const expected = ext === 'pdf' ? 'pdf' : 'zip';
    if (kind !== expected) return fail('The file says it is .' + ext + ' but it isn’t. ' + (KIND_NOTE[kind] || 'Its contents do not match') + '.');
    checks.push({ ok: true, label: 'Format verified from the file’s contents, not its name' });

    let published, stripped, text, hiddenText = '', embeddedImageCount = 0, likelyScan = false, pageCount = null;

    if (ext === 'pdf') {
      const r = await checkAndStripPdf(buffer);
      if (r.error) return fail(r.error + '.');
      checks.push({ ok: true, label: 'No scripts, launch actions or hidden files' });
      published = r.buffer; stripped = r.stripped; pageCount = r.pageCount;
      try {
        const t = await extractPdfText(published);
        text = t.body;
      } catch (e) {
        text = ''; // the student can paste the text instead
        console.warn('PDF text extraction failed:', e.message);
      }
      likelyScan = text.replace(/\s/g, '').length < 60 * Math.max(1, pageCount || 1);
    } else {
      let zip;
      try { zip = await JSZip.loadAsync(buffer); } catch (e) { return fail('The file is damaged and could not be opened.'); }
      const names = Object.keys(zip.files);
      if (names.length > MAX_PARTS) return fail('The file has an unusual structure and could not be accepted.');
      let total = 0;
      for (const n of names) total += (zip.files[n]._data && zip.files[n]._data.uncompressedSize) || 0;
      if (total > MAX_UNZIPPED) return fail('The file expands to an unreasonable size and could not be accepted.');

      const main = ext === 'docx' ? 'word/document.xml' : 'ppt/presentation.xml';
      if (!zip.file(main) || !zip.file('[Content_Types].xml')) {
        return fail(ext === 'docx' ? 'This is not a real Word document.' : 'This is not a real PowerPoint file.');
      }
      const ct = await zip.file('[Content_Types].xml').async('string');
      const lower = names.map((n) => n.toLowerCase());
      if (lower.some((n) => n.endsWith('vbaproject.bin') || n.endsWith('vbadata.xml')) || /macroEnabled/i.test(ct)) {
        return fail('The file contains macros, which can run programs on a reader’s computer.');
      }
      if (lower.some((n) => /(^|\/)activex\//.test(n))) return fail('The file contains ActiveX controls, which can run programs.');
      if (lower.some((n) => /(^|\/)embeddings\/.*\.(bin|exe|dll|js|vbs|bat|cmd|ps1|jar|msi|scr)$/.test(n))) {
        return fail('The file has another program or object embedded inside it.');
      }
      checks.push({ ok: true, label: 'No macros, ActiveX or embedded programs' });

      embeddedImageCount = names.filter((n) => /\/media\//.test(n) && IMAGE_RE.test(n)).length;
      stripped = await stripOffice(zip, ext);
      const extracted = await extractOffice(zip, ext);
      text = extracted.body; hiddenText = extracted.hidden;
      published = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    }

    checks.push({ ok: true, label: 'Hidden metadata removed', detail: stripped.length ? stripped.length + ' item(s)' : 'none found' });
    checks.push({ ok: true, label: 'Text read for the reading view and screening', detail: (text || '').length + ' characters' });

    return {
      ok: true, errors: [], checks, ext, published,
      strippedMetadata: stripped,
      text: cleanText(text || '').trim(),
      hiddenText: cleanText(hiddenText || ''),
      embeddedImageCount, likelyScan, pageCount
    };
  }

  /* ---------------- Staging and storing ---------------- */

  // A checked file waits here until the student submits the form
  const staged = new Map();
  let stagedCount = 0;

  const MIME = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  };

  const toDataUrl = (bytes, ext) => 'data:' + MIME[ext] + ';base64,' + btoa(latin1(bytes));

  // Checks and cleans a File the student picked. Returns what the submit form shows.
  async function check(file, me, maxBytes) {
    const buffer = new Uint8Array(await file.arrayBuffer());
    const result = await processUpload({ buffer, originalName: file.name, maxBytes });
    if (!result.ok) return { ok: false, errors: result.errors, checks: result.checks };
    const id = 'up' + (++stagedCount);
    staged.set(id, {
      id, userId: me.id, ext: result.ext, originalName: file.name.slice(0, 200), size: buffer.length,
      original: toDataUrl(buffer, result.ext), published: toDataUrl(result.published, result.ext),
      text: result.text, hiddenText: result.hiddenText, strippedMetadata: result.strippedMetadata,
      embeddedImageCount: result.embeddedImageCount, likelyScan: result.likelyScan
    });
    return {
      ok: true, uploadId: id, checks: result.checks, text: result.text,
      strippedMetadata: result.strippedMetadata, embeddedImageCount: result.embeddedImageCount,
      likelyScan: result.likelyScan, format: result.ext, size: buffer.length,
      // The writer's own name typed into the text, headers or footers
      nameHits: findNameInText(me.displayName, [result.text, result.hiddenText].join('\n'))
    };
  }

  function get(id, userId) {
    const u = staged.get(String(id || ''));
    return u && u.userId === userId ? u : null;
  }

  // Moves a staged file into the saved data for a work; returns the keys of its two copies
  function commit(u, workId, versionNumber) {
    const base = workId + '/v' + versionNumber;
    WL.db.state.files[base + '-original'] = u.original;
    WL.db.state.files[base + '-published'] = u.published;
    staged.delete(u.id);
    return { originalFileKey: base + '-original', publishedFileKey: base + '-published' };
  }

  // The copy of a piece someone may download: the cleaned file for anyone who may read it,
  // the original only for people allowed to see who wrote it, and the text if no file was
  // kept (the sample pieces, or a file the browser had no room to save).
  function download(me, workId, original) {
    const s = WL.db.state;
    const w = s.works.find((x) => x.id === workId);
    if (!w || !WL.rules.canViewWork(me, w, s.settings)) return null;
    if (original && !WL.rules.canSeeAuthorOf(me, w, s.settings)) return null;
    const name = (w.title || 'writing').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'writing';
    const url = s.files[original ? w.originalFileKey : w.publishedFileKey];
    if (url) return { url, name: name + (original ? ' (original)' : '') + '.' + w.format };
    return { url: 'data:text/plain;charset=utf-8,' + encodeURIComponent(w.title + '\n\n' + (w.body || '')), name: name + '.txt' };
  }

  WL.uploads = { check, get, commit, download, processUpload, findNameInText };
})(window.WL);
