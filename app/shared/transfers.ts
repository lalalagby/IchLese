import type {Ready,Selection,Result} from './bridge.js';
export type TransferKind='backup'|'restore'|'migrate';
export type TransferChoice={kind:TransferKind;selectionId:string;summary:string};
export type TransferResult={kind:'backup';backupId:string;locationLabel:string}|{kind:'restore';libraryId:string;selection:Selection&{kind:'existing'}}|{kind:'migrate';workspace:Ready};
export type TransferState={operationId:string;kind:TransferKind}&({phase:'running';step:'preparing'|'copying'|'verifying'|'publishing'|'switching';canCancel:boolean}|{phase:'succeeded';result:TransferResult}|{phase:'cancelled'}|{phase:'failed';code:string});
export type TransferSource={session:string;revision:number}|null;
export type TransfersBridge={chooseTransfer(kind:TransferKind):Promise<Result<TransferChoice|null>>;startTransfer(operationId:string,selectionId:string,source:TransferSource):Promise<Result<TransferState>>;getTransfer(operationId:string):Promise<Result<TransferState>>;cancelTransfer(operationId:string):Promise<Result<'requested'|'too-late'|'finished'>>};
