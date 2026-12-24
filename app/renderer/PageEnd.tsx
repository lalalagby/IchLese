import React from 'react';
export function PageEnd({more,hasMore,loading,error,retry}:{more:()=>void;hasMore:boolean;loading:boolean;error:string;retry:()=>void}) {
 if(!hasMore&&!loading&&!error)return null;
 return <div className="page-end">{error?<p role="alert">{error}<button type="button" onClick={retry}>重试读取</button></p>:<>{loading&&<p role="status">正在读取…</p>}{hasMore&&<button type="button" disabled={loading} onClick={more}>加载更多</button>}</>}</div>;
}
