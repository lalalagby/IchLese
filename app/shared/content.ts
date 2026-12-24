export const originalPdfByteLimit = 256 * 1024 * 1024;
export const bookImageByteLimit = 64 * 1024 * 1024;
export const oversizedBookImageMessage = '单张插图超过 64 MiB，无法显示。';
export type BookFormat = 'docx' | 'pdf' | 'epub';
export type TableCell = string | (string | {ref:string})[];
export type BookListItem = Book & {lastOpenedRevision:number|null;coverDigest:string|null};
export type Book = { book_id: string; fingerprint: string; title: string; format: BookFormat; original_path: string; imported_at: string };
export type SourceMap = { page: number; bbox: number[] };
export type ContentNode = { type: 'title' | 'heading' | 'paragraph'; text: string; level?: number; pdfPoint?: [number,number]; source_map?: SourceMap }
  | { type: 'list'; items: string[]; ordered: boolean; source_map?: SourceMap }
  | { type: 'table'; rows: TableCell[][]; source_map?: SourceMap }
  | { type: 'image'; ref: string; source_map?: SourceMap };
export type ContentUnit = { id: string; section_id: string; kind: string; node_index: number; text?: string; item_index?: number; ordered?: boolean; ref?: string; rows?: TableCell[][]; source_map?: SourceMap };
export type Content = {
  version: 1 | 2; layout?: 'original-pdf'; document: {type:'document'; children:ContentNode[]};
  identity: {type:'stable_content'; book_fingerprint:string; content_id:string; units:ContentUnit[]};
  outline: {title:string; level:number; unitId:string; offset?:number}[];
  resources: {ref:string; path:string; sha256:string; mime:string; size:number}[];
  pageCount: number | null; pageSizes: number[][]; pageOrigins?: [number, number][];
};
export type Preview = {kind:'preview'; token:string; title:string; format:BookFormat; warnings:string[]; content:Content};
export type Prepared = Preview | {kind:'duplicate';book:Book;removed?:boolean} | {kind:'rejected';reason:string;warnings:string[]};
export type ImportFile = {id:string; name:string};
