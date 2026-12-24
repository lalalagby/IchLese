import path from 'node:path';
import { mkdir, copyFile, cp } from 'node:fs/promises';
const output=(name)=>path.resolve(process.argv[2]??'.',name);
await mkdir(output('dist-main/main/library/migrations'), { recursive: true });
await copyFile('main/library/migrations/0001-initialize-library.sql', output('dist-main/main/library/migrations/0001-initialize-library.sql'));

await copyFile('main/library/migrations/0002-import-books.sql', output('dist-main/main/library/migrations/0002-import-books.sql'));

await copyFile('main/library/migrations/0003-reader-state.sql', output('dist-main/main/library/migrations/0003-reader-state.sql'));
await mkdir(output('dist/pdf'),{recursive:true});
await copyFile('node_modules/pdfjs-dist/build/pdf.worker.min.mjs',output('dist/pdf/pdf.worker.min.mjs'));
for(const directory of ['cmaps','standard_fonts','wasm'])await cp('node_modules/pdfjs-dist/'+directory,output('dist/pdf/'+directory),{recursive:true});

await copyFile('main/library/migrations/0004-reading-notes.sql', output('dist-main/main/library/migrations/0004-reading-notes.sql'));

await copyFile('main/library/migrations/0005-note-pages.sql', output('dist-main/main/library/migrations/0005-note-pages.sql'));
await copyFile('main/library/migrations/0006-book-presentation.sql', output('dist-main/main/library/migrations/0006-book-presentation.sql'));
await copyFile('main/library/migrations/0008-book-removal.sql', output('dist-main/main/library/migrations/0008-book-removal.sql'));
await copyFile('main/library/migrations/0007-book-formats.sql', output('dist-main/main/library/migrations/0007-book-formats.sql'));
