import path from 'node:path';
import React from 'react';
import {createHash} from 'node:crypto';
import {renderToString} from 'react-dom/server';
import {createCache,extractStyle,StyleProvider} from '@ant-design/cssinjs';
import {ConfigProvider,Splitter} from 'antd';
import {readFile,writeFile} from 'node:fs/promises';
// Bake the approved theme; CSP permits only these exact generated style contents.
const cache=createCache();
renderToString(React.createElement(StyleProvider,{cache},
  React.createElement(ConfigProvider,{theme:{hashed:false,cssVar:{key:'ichlese'}}},
    React.createElement(Splitter,null,React.createElement(Splitter.Panel,null),React.createElement(Splitter.Panel,{collapsible:true})))));
const dist=path.resolve(process.argv[2]??'.','dist');
await writeFile(path.join(dist,'splitter.css'),extractStyle(cache,true));
const styleTags=extractStyle(cache);
// CSS-in-JS creates an empty style element before assigning its generated content.
const contents=['',...[...styleTags.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(([,css])=>css)];
const hashes=contents.map(css=>`'sha256-${createHash('sha256').update(css).digest('base64')}'`);
const html=(await readFile(path.join(dist,'index.html'),'utf8')).replace("style-src 'self'","style-src 'self' "+hashes.join(' '));
await writeFile(path.join(dist,'index.html'),html.replace('</head>','<link rel="stylesheet" href="./splitter.css"></head>'));
