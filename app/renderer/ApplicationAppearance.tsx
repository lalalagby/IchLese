import {useState} from 'react';
import {PaletteIcon} from '@phosphor-icons/react/dist/csr/Palette';

const themes={light:'浅色',eye:'护眼',dark:'深色'} as const;
const fonts={system:'系统字体',bundled:'思源宋体'} as const;
type Appearance={theme:keyof typeof themes;font:keyof typeof fonts};
const defaults:Appearance={theme:'light',font:'system'};
// The fixed ichlese://bundle origin belongs to the Electron user profile.
const storageKey='ichlese.applicationAppearance';
function readAppearance():Appearance{
  try{
    const value=JSON.parse(localStorage.getItem(storageKey)??'null');
    return {theme:typeof value?.theme==='string' && Object.hasOwn(themes,value.theme)?value.theme:defaults.theme,
      font:typeof value?.font==='string' && Object.hasOwn(fonts,value.font)?value.font:defaults.font};
  }catch{return defaults;}
}
function apply(value:Appearance){
  document.documentElement.dataset.appTheme=value.theme;
  document.documentElement.dataset.appFont=value.font;
}
apply(readAppearance());

export function ApplicationAppearance(){
  const [value,setValue]=useState(readAppearance);
  const [error,setError]=useState('');
  function change(next:Appearance){
    try{localStorage.setItem(storageKey,JSON.stringify(next));}
    catch{setError('应用外观未能保存，请重试。');return;}
    apply(next);setValue(next);setError('');
  }
  return <section><div className="settings-icon"><PaletteIcon size={24}/></div>
    <div><h2>应用外观</h2>{error&&<p role="alert">{error}</p>}</div>
    <div className="app-appearance">
      <label>应用主题<select value={value.theme} onChange={e=>change({...value,theme:e.target.value as Appearance['theme']})}>
        {Object.entries(themes).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
      <label>界面字体<select value={value.font} onChange={e=>change({...value,font:e.target.value as Appearance['font']})}>
        {Object.entries(fonts).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
    </div></section>;
}
