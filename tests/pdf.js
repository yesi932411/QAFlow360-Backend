'use strict';

// PDF mínimo de una página con una línea de texto por elemento (Helvetica, WinAnsi), para probar la
// importación sin depender de una librería que genere PDF.
function pdfDeTexto(lineas) {
  const escapar = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const contenido = ['BT', '/F1 11 Tf', '14 TL', '50 800 Td',
    ...lineas.map((l) => `(${escapar(l)}) Tj T*`), 'ET'].join('\n');
  const flujo = Buffer.from(contenido, 'latin1');
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null, // flujo de contenido
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  const partes = [Buffer.from('%PDF-1.4\n', 'latin1')];
  const offsets = [];
  let largo = partes[0].length;
  objetos.forEach((o, i) => {
    offsets.push(largo);
    const cuerpo = o === null
      ? Buffer.concat([Buffer.from(`${i + 1} 0 obj\n<< /Length ${flujo.length} >>\nstream\n`, 'latin1'), flujo, Buffer.from('\nendstream\nendobj\n', 'latin1')])
      : Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, 'latin1');
    partes.push(cuerpo);
    largo += cuerpo.length;
  });
  const xref = [`xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${largo}\n%%EOF\n`].join('');
  partes.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(partes);
}

module.exports = { pdfDeTexto };
