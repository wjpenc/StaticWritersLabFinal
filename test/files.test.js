// Metadata-stripping regression tests (spec 2.2: "Automated tests confirming
// that a published file contains no author metadata ... part of the test suite,
// not a manual check").
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { WL, root } = require('./load-site');

const { processUpload, findNameInText } = WL.uploads;
const JSZip = window.JSZip;
const { PDFDocument } = window.PDFLib;

const NAME = 'Harper Nguyen';
const MAX = 25 * 1024 * 1024;

// Builds a Word file that carries the writer's name in every hidden place Word uses
async function leakyDocx() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>' +
    '<Override PartName="/word/people.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.people+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
    '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>' +
    '<Relationship Id="rId6" Type="http://schemas.microsoft.com/office/2011/relationships/people" Target="people.xml"/></Relationships>');
  zip.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p w:rsidR="00A1B2C3"><w:r><w:t>The lighthouse keeper had not spoken in three years.</w:t></w:r></w:p>' +
    '<w:p><w:commentRangeStart w:id="0"/><w:r><w:t xml:space="preserve">The storm </w:t></w:r>' +
    '<w:ins w:id="1" w:author="' + NAME + '" w:date="2026-10-01T00:00:00Z"><w:r><w:t>took everything.</w:t></w:r></w:ins>' +
    '<w:del w:id="2" w:author="' + NAME + '" w:date="2026-10-01T00:00:00Z"><w:r><w:delText>A secret first draft sentence.</w:delText></w:r></w:del>' +
    '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>' +
    '</w:body></w:document>');
  zip.file('word/comments.xml', '<?xml version="1.0"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:comment w:id="0" w:author="' + NAME + '" w:initials="HN"><w:p><w:r><w:t>Note to self: Ms. Okafor said fix this</w:t></w:r></w:p></w:comment></w:comments>');
  zip.file('word/people.xml', '<?xml version="1.0"?><w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:person w15:author="' + NAME + '"/></w15:people>');
  zip.file('word/settings.xml', '<?xml version="1.0"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:attachedTemplate r:id="rId1"/><w:rsids><w:rsidRoot w:val="00A1B2C3"/></w:rsids></w:settings>');
  zip.file('docProps/core.xml', '<?xml version="1.0"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    '<dc:creator>' + NAME + '</dc:creator><cp:lastModifiedBy>' + NAME + '</cp:lastModifiedBy><dc:title>Nguyen essay</dc:title></cp:coreProperties>');
  zip.file('docProps/app.xml', '<?xml version="1.0"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>Nguyen Family</Company><Manager>' + NAME + '</Manager></Properties>');
  zip.file('docProps/custom.xml', '<?xml version="1.0"?><Properties><property name="Owner"><vt:lpwstr>' + NAME + '</vt:lpwstr></property></Properties>');
  return zip.generateAsync({ type: 'uint8array' });
}

async function allText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  let out = Object.keys(zip.files).join('\n');
  for (const n of Object.keys(zip.files)) if (!zip.files[n].dir) out += '\n' + await zip.file(n).async('string');
  return out;
}

test('a Word file with the writer\'s name hidden everywhere comes out clean', async () => {
  const r = await processUpload({ buffer: await leakyDocx(), originalName: 'Nguyen_Rough_Draft.docx', maxBytes: MAX });
  assert.strictEqual(r.ok, true, r.errors.join(' '));
  const published = await allText(r.published);
  for (const leak of ['Harper', 'Nguyen', 'HN"', 'Okafor', 'A secret first draft sentence', 'rsid', 'attachedTemplate']) {
    assert.ok(!published.includes(leak), 'published copy still contains "' + leak + '"');
  }
  // The real writing survived, with the tracked insertion accepted
  assert.match(r.text, /The lighthouse keeper had not spoken in three years\./);
  assert.match(r.text, /The storm took everything\./);
  // And the parts that were removed are listed for the writer
  assert.ok(r.strippedMetadata.some((s) => s.startsWith('docProps/core.xml')));
  assert.ok(r.strippedMetadata.includes('word/comments.xml'));
});

test('the cleaned Word file is still a valid document', async () => {
  const r = await processUpload({ buffer: await leakyDocx(), originalName: 'a.docx', maxBytes: MAX });
  const zip = await JSZip.loadAsync(r.published);
  const rels = await zip.file('word/_rels/document.xml.rels').async('string');
  assert.ok(!rels.includes('comments.xml') && !rels.includes('people.xml'), 'relationships to removed parts were left behind');
  const types = await zip.file('[Content_Types].xml').async('string');
  assert.ok(!types.includes('/word/comments.xml') && !types.includes('/docProps/custom.xml'));
  const doc = await zip.file('word/document.xml').async('string');
  assert.ok(!/commentReference|commentRange/.test(doc));
});

test('the files in test-files pass or fail as labelled', async () => {
  const dir = path.join(root, 'test-files');
  for (const f of fs.readdirSync(dir)) {
    const r = await processUpload({ buffer: new Uint8Array(fs.readFileSync(path.join(dir, f))), originalName: f, maxBytes: MAX });
    assert.strictEqual(r.ok, f.startsWith('PASS'), f + ': ' + r.errors.join(' '));
  }
});

test('a PDF loses its author, creator and XMP metadata', async () => {
  const doc = await PDFDocument.create();
  doc.addPage().drawText('My essay about the river and what it carried.');
  doc.setAuthor(NAME); doc.setCreator('Microsoft Word - Nguyen'); doc.setTitle('Nguyen final draft'); doc.setProducer('Word');
  const r = await processUpload({ buffer: await doc.save(), originalName: 'essay.pdf', maxBytes: MAX });
  assert.strictEqual(r.ok, true, r.errors.join(' '));
  const raw = Buffer.from(r.published).toString('latin1');
  assert.ok(!raw.includes('Nguyen') && !raw.includes('Harper'), 'PDF still names the writer');
  const again = await PDFDocument.load(r.published, { updateMetadata: false });
  assert.strictEqual(again.getAuthor(), undefined);
});

test('a PDF with JavaScript is rejected, even inside a compressed object stream', async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.catalog.set(doc.context.obj('OpenAction'), doc.context.obj({ S: 'JavaScript', JS: doc.context.obj('app.alert(1)') }));
  const buf = await doc.save({ useObjectStreams: true });
  const r = await processUpload({ buffer: buf, originalName: 'x.pdf', maxBytes: MAX });
  assert.strictEqual(r.ok, false);
});

test('files are judged by their contents, not their names', async () => {
  const exe = new Uint8Array(202); exe.set([0x4d, 0x5a]);
  assert.strictEqual((await processUpload({ buffer: exe, originalName: 'essay.docx', maxBytes: MAX })).ok, false);
  const pdfAsDocx = new Uint8Array(fs.readFileSync(path.join(root, 'test-files', 'PASS - Essay.pdf')));
  assert.strictEqual((await processUpload({ buffer: pdfAsDocx, originalName: 'essay.docx', maxBytes: MAX })).ok, false);
  assert.strictEqual((await processUpload({ buffer: new Uint8Array(30), originalName: 'essay.docm', maxBytes: MAX })).ok, false);
  assert.strictEqual((await processUpload({ buffer: new Uint8Array(2048), originalName: 'big.pdf', maxBytes: 1024 })).ok, false);
});

test('the writer is warned when their own name is typed in the text', () => {
  assert.strictEqual(findNameInText('Harper Nguyen', 'By Harper Nguyen\n\nThe lighthouse...').length, 2);
  assert.strictEqual(findNameInText('Mrs. Jacquie Carson', 'A story about carsons and harps').length, 0);
});
