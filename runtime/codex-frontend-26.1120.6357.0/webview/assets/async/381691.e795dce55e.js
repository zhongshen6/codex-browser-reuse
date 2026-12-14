export const __rspack_esm_ids=[381691];export const __webpack_modules__={gtZG(e,a,t){var r=t("ABep"),n=t("QosV"),i=t("sXTZ"),o=t("n6fU"),d=t("gz4m"),l=t("N0bB"),s=t("DBCl"),c=t("zd8w"),f=t("Wf1j"),g=t("Ovip"),u=t("uNhY");t("SV8P");var p=t("RxZZ"),m=t("kkEw"),h=t("a6Zv"),b=t("bIvi");function k(e){return e.focus({preventScroll:!0})}function x(e,a,t){return new o.K(e,a,t)}(0,i.J)("mermaid-source",async()=>{let{default:e}=await t.e(106779).then(t.bind(t,"L2Bi"));return{default:e.map(e=>({...e,name:"mermaid-source",scopeName:"source.mermaid",aliases:[],injectionSelector:void 0,patterns:[{include:"#mermaid"}]}))}}),t.d(a,{},{MermaidCodeEditor:function(e){let a,t,i,o,v,y,R,$,w,E,O,S,L,D=(0,n.c)(30),{initialCode:C,editStateKey:_,onChange:N,onBlur:A}=e,T=(0,f.A)(),I=(0,h.Y)()?"dark":"light",z=(0,p.iK)("dark"===I?s.oKj.darkCodeThemeId:s.oKj.lightCodeThemeId);D[0]!==N?(a=e=>N?.(e.contents),D[0]=N,D[1]=a):a=D[1];let B=(0,b.K)(a),j=(0,c.useEffectEvent)(A);D[2]!==j?(t=()=>()=>j(),D[2]=j,D[3]=t):t=D[3],D[4]===Symbol.for("react.memo_cache_sentinel")?(i=[],D[4]=i):i=D[4],(0,c.useEffect)(t,i);let P=null!=N;D[5]===Symbol.for("react.memo_cache_sentinel")?(o={"mermaid-source":{lineComment:"%%"}},D[5]=o):o=D[5],D[6]!==B?(v={languageCommentConfig:o,onAttach:k,onChange:e=>{let{file:a}=e;return B(a)}},D[6]=B,D[7]=v):v=D[7],D[8]!==T?(y=T.formatMessage({id:"chatgpt.codeBlocks.editor.ariaLabel",defaultMessage:"Edit code"}),D[8]=T,D[9]=y):y=D[9],D[10]!==C||D[11]!==y?(R={name:y,contents:C,lang:"mermaid-source",cacheKey:"mermaid-source"},D[10]=C,D[11]=y,D[12]=R):R=D[12],D[13]===Symbol.for("react.memo_cache_sentinel")?($=(0,u.S)(),D[13]=$):$=D[13],D[14]!==z||D[15]!==I?(w=(0,m.oW)(z,I),D[14]=z,D[15]=I,D[16]=w):w=D[16];let M=w.name;return D[17]===Symbol.for("react.memo_cache_sentinel")?(E=(0,g.M)({includeDiffHeader:!1,includeSimpleLineSeparators:!1,rootSelector:"[data-file]",surface:"var(--color-surface)"}),D[17]=E):E=D[17],D[18]!==w.name||D[19]!==I?(O={preferredHighlighter:$,disableFileHeader:!0,overflow:"wrap",theme:M,themeType:I,useTokenTransformer:!0,unsafeCSS:E},D[18]=w.name,D[19]=I,D[20]=O):O=D[20],D[21]!==_||D[22]!==O||D[23]!==P||D[24]!==v||D[25]!==R?(S=(0,r.jsx)(d.eo,{createEditor:x,children:(0,r.jsx)(l.Z,{className:"[--diffs-editor-selection-bg:var(--color-background-text-selection)] [--diffs-min-number-column-width:1ch]",disableWorkerPool:!0,edit:P,editStateKey:_,editorOptions:v,file:R,options:O})}),D[21]=_,D[22]=O,D[23]=P,D[24]=v,D[25]=R,D[26]=S):S=D[26],D[27]!==A||D[28]!==S?(L=(0,r.jsx)("div",{className:"h-full overflow-auto pe-4",onBlur:A,children:S}),D[27]=A,D[28]=S,D[29]=L):L=D[29],L}})},Ovip(e,a,t){let r="var(--color-surface)",n=`color-mix(
  in srgb,
  var(--codex-diffs-surface) 94%,
  var(--color-surface)
)`,i=`color-mix(
  in srgb,
  var(--codex-diffs-surface) 94%,
  var(--color-text-info)
)`,o=`color-mix(
  in srgb,
  var(--codex-diffs-surface) 92%,
  var(--color-surface)
)`,d=`color-mix(
  in lab,
  var(--codex-diffs-surface) 98.5%,
  var(--diffs-mixer)
)`,l=`light-dark(
  color-mix(in lab, var(--diffs-light-bg, #fff) 91%, var(--diffs-addition-base)),
  color-mix(in lab, var(--diffs-dark-bg, #000) 85%, var(--diffs-addition-base))
)`,s=`light-dark(
  color-mix(in lab, var(--diffs-light-bg, #fff) 91%, var(--diffs-deletion-base)),
  color-mix(in lab, var(--diffs-dark-bg, #000) 85%, var(--diffs-deletion-base))
)`,c=`light-dark(
  color-mix(
    in lab,
    var(--diffs-light-bg, #fff) 80%,
    var(--diffs-addition-base)
  ),
  color-mix(
    in lab,
    var(--diffs-dark-bg, #000) 70%,
    var(--diffs-addition-base)
  )
)`,f=`light-dark(
  color-mix(
    in lab,
    var(--diffs-light-bg, #fff) 80%,
    var(--diffs-deletion-base)
  ),
  color-mix(
    in lab,
    var(--diffs-dark-bg, #000) 75%,
    var(--diffs-deletion-base)
  )
)`,g=`
  --codex-diffs-surface: ${r};
  --codex-diffs-context-surface: ${n};
  --codex-diffs-separator-surface: ${i};
  --codex-diffs-hover-surface: ${o};
  --codex-diffs-header-surface: var(--codex-diffs-surface);
  --codex-diffs-context-number: ${d};
  --codex-diffs-addition-number: ${l};
  --codex-diffs-deletion-number: ${s};
  --codex-diffs-addition-hover: ${c};
  --codex-diffs-deletion-hover: ${f};
  /* Keep unhighlighted lines readable while syntax tokens are pending. */
  --diffs-dark: var(--color-text);
  --diffs-light: var(--color-text);
  --diffs-bg-context-override: var(--codex-diffs-context-surface);
  --diffs-bg-separator-override: var(--codex-diffs-separator-surface);
  --diffs-bg-hover-override: var(--codex-diffs-hover-surface);
`;t.d(a,{},{M:function({alignCommentGutter:e=!1,includeDiffHeader:a,includeSimpleLineSeparators:t,rootSelector:r,surface:n,useReviewLineInfoSeparators:i=!1}){let o=a?`[data-diffs-header],
  ${r}`:r,d=t?`
  :host(.composer-diff-simple-line) [data-separator]:empty {
    background-color: transparent;
  }

  :host(.composer-diff-simple-line) [data-separator]:empty::after {
    content: "";
    grid-column: 2 / 3;
    align-self: center;
    margin-inline: 1ch;
    border-top: 1px solid color-mix(in srgb, var(--diffs-fg) 18%, transparent);
  }
`:"",l=e?`
  ${r} [data-column-number] {
    padding-inline-start: calc(var(--spacing) * 10);
  }
`:"",s=i?`
  ${r} [data-column-number] {
    padding-inline: 1.5ch;
    text-align: center;
  }

  ${r} [data-separator='line-info'] :is([data-separator-wrapper], [data-expand-button], [data-separator-content]) {
    border-radius: 0;
  }

  ${r} [data-separator='line-info'] [data-separator-wrapper] {
    padding: 0;
  }

  ${r} [data-unified] [data-separator='line-info'] [data-separator-wrapper] {
    grid-template-columns: var(--diffs-column-number-width) minmax(0, 1fr);
  }

  ${r} [data-unified] [data-separator='line-info'] [data-expand-button] {
    min-width: 0;
  }

  /* Pierre duplicates split separators into each gutter and content cell. */
  ${r} [data-deletions] [data-gutter] [data-separator='line-info'] [data-separator-wrapper] {
    background-color: var(--diffs-bg);
    grid-template-columns: minmax(0, 1fr);
  }

  ${r} [data-deletions] [data-gutter] [data-separator='line-info'] [data-separator-content],
  ${r} [data-deletions] [data-content] [data-separator='line-info'] [data-expand-button] {
    display: none;
  }

  ${r} [data-deletions] [data-content] [data-separator='line-info'] [data-separator-wrapper] {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  ${r} [data-deletions] [data-content] [data-separator='line-info'] [data-separator-content] {
    grid-column: 1;
  }

  ${r} [data-additions] [data-gutter] [data-separator='line-info'],
  ${r} [data-additions] [data-gutter] [data-separator='line-info'] [data-separator-wrapper] {
    background-color: var(--diffs-bg-separator);
  }

  ${r}[data-overflow='scroll'] [data-additions] [data-gutter] [data-separator='line-info'] [data-separator-wrapper] {
    width: 100cqi;
  }

  ${r} [data-additions] [data-content] [data-separator='line-info'] [data-separator-wrapper] {
    margin-inline-end: 0;
  }
`:"",c=`
  /* Preserve the pre-beta split-column width instead of reserving a scrollbar gutter in every pane. */
  ${r} [data-code] {
    scrollbar-gutter: auto;
  }

  ${r} [data-line-type='change-addition']:is([data-line], [data-no-newline]) {
    --diffs-computed-diff-line-bg: var(--diffs-bg-addition);
  }

  ${r} [data-line-type='change-addition']:is([data-column-number], [data-gutter-buffer]) {
    --diffs-computed-diff-line-bg: var(--codex-diffs-addition-number);
  }

  ${r} [data-line-type='change-deletion']:is([data-line], [data-no-newline]) {
    --diffs-computed-diff-line-bg: var(--diffs-bg-deletion);
  }

  ${r} [data-line-type='change-deletion']:is([data-column-number], [data-gutter-buffer]) {
    --diffs-computed-diff-line-bg: var(--codex-diffs-deletion-number);
  }

  ${r} [data-line-type='change-addition'][data-hovered]:not([data-selected-line]) {
    --diffs-computed-hovered-line-bg: var(--codex-diffs-addition-hover);
  }

  ${r} [data-line-type='change-deletion'][data-hovered]:not([data-selected-line]) {
    --diffs-computed-hovered-line-bg: var(--codex-diffs-deletion-hover);
  }
`;return`
  [data-unmodified-lines][hidden] { display: none !important; }
  [data-expand-index] [data-separator-content]:hover {
    text-decoration: none;
    & > :not([data-context-message="loading"]) {
      text-decoration: underline;
    }
  }
  [data-context-pending] > svg { visibility: hidden; }
  [data-context-pending] {
    position: relative;
    color: var(--diffs-fg-number);
  }
  [data-context-pending]::after, [data-context-label-pending]::before {
    content: "";
    position: absolute;
    inset: 0;
    margin: auto;
    width: 11px;
    height: 11px;
    box-sizing: border-box;
    border: 1.5px solid currentColor;
    border-inline-end-color: transparent;
    border-radius: 50%;
    animation: codex-context-loading .8s linear infinite;
    animation-play-state: var(--decorative-animation-play-state, running);
  }
  [data-context-label-pending]::before {
    position: static;
    display: inline-block;
    margin-inline-end: .5em;
    vertical-align: middle;
  }
  @keyframes codex-context-loading { to { transform: rotate(1turn); } }
  @media (prefers-reduced-motion: reduce) { [data-context-pending]::after, [data-context-label-pending]::before { animation: none; } }
  [data-context-message="error"] { color: var(--diffs-fg); }
  [data-context-retry] {
    font: inherit;
    color: inherit;
    background: transparent;
    border: 0;
    padding: 0;
    cursor: var(--cursor-interaction);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  ${o} {
    ${g}
    --diffs-bg: ${n} !important;
    background-color: ${n} !important;
  }

  ${r} [data-language-symbol-highlight] {
    background-color: var(--color-background-secondary-ghost-hover) !important;
  }

  ${r} [data-language-symbol-link] {
    text-decoration: underline;
    cursor: var(--cursor-interaction);
  }

  ${r} [data-utility-button] {
    background-color: var(--color-text);
    color: var(--color-surface-secondary);
    border: none;
    border-radius: 4px;
    margin-right: 0;
  }

  ${r} [data-utility-button]:hover {
    background-color: color-mix(
      in srgb,
      var(--color-text) 88%,
      var(--color-surface-secondary)
    );
  }

  ${r} [data-selected-line][data-line-annotation] {
    background-color: var(--diffs-bg);
  }

  [data-placeholder][data-loading] {
    --codex-diffs-placeholder-base: color-mix(
      in srgb,
      var(--color-codex-description) 10%,
      transparent
    );
    --codex-diffs-placeholder-highlight: color-mix(
      in srgb,
      var(--color-codex-description) 16%,
      transparent
    );
    position: relative;
    overflow: hidden;
    background-image: linear-gradient(
      to right,
      var(--codex-diffs-placeholder-base) 0 82%,
      transparent 82%
    );
    background-position: 12px 8px;
    background-size: calc(100% - 24px) 22px;
    background-repeat: repeat-y;
  }

  [data-placeholder][data-loading]::before {
    content: "";
    position: absolute;
    inset: 8px 12px;
    background: linear-gradient(
      90deg,
      transparent 0%,
      var(--codex-diffs-placeholder-highlight) 50%,
      transparent 100%
    );
    transform: translateX(-100%);
    animation: codex-diffs-placeholder-shimmer 3000ms linear infinite;
    mask-image: repeating-linear-gradient(
      to bottom,
      #000 0 14px,
      transparent 14px 22px
    );
  }

  @media (prefers-reduced-motion: reduce) {
    [data-placeholder][data-loading]::before {
      animation: none;
    }
  }

  @keyframes codex-diffs-placeholder-shimmer {
    to {
      transform: translateX(100%);
    }
  }

${c}

  ${r} [data-line-type="change-deletion"][data-column-number]::before {
    background-color: var(--diffs-deletion-base);
    background-image: none;
  }

  /* Cover fractional-pixel gaps between consecutive solid change markers. */
  ${r} [data-line-type="change-addition"][data-column-number]
    + [data-line-type="change-addition"][data-column-number]::before,
  ${r} [data-line-type="change-deletion"][data-column-number]
    + [data-line-type="change-deletion"][data-column-number]::before {
    contain: none;
    top: -1px;
    height: calc(100% + 1px);
  }

${s}

${l}

${d}`},T:function(e,a){return e?"diff"===a?"var(--color-codex-diff-surface)":r:"var(--color-surface-secondary)"}})},uNhY(e,a,t){t.d(a,{},{S:function(){}})},SV8P(e,a,t){var r=t("tPhx"),n=t("kkEw");let i={comment:["comment"],string:["string"],"string.escape":["constant.character.escape"],"string.regex":["string.regexp"],"text.literal":["markup.inline.raw"],keyword:["keyword","storage.type","storage.modifier"],operator:["keyword.operator"],preproc:["keyword.control.directive"],boolean:["constant.language.boolean","constant.language"],number:["constant.numeric"],constant:["constant"],variable:["variable"],"variable.special":["variable.language"],"variable.parameter":["variable.parameter"],property:["variable.other.property","support.type.property-name"],"property.json_key":["support.type.property-name.json"],function:["entity.name.function","support.function"],constructor:["entity.name.type.class"],type:["entity.name.type","support.type"],attribute:["entity.other.attribute-name"],tag:["entity.name.tag"],punctuation:["punctuation"],link_text:["markup.underline.link"],link_uri:["markup.underline.link","string.other.link"],"diff.plus":["markup.inserted.diff"],"diff.minus":["markup.deleted.diff"],emphasis:["markup.italic"],"emphasis.strong":["markup.bold"],title:["markup.heading"]};for(let e of(0,n.I9)())(0,r.K)(e.name,async()=>(function(e,a){let t=a.tokenColors??a.settings??[],r=t.find(e=>null==e.scope)?.settings,n="light"===a.type?"light":"dark",o=a.fg??a.colors?.["editor.foreground"]??r?.foreground??("light"===n?"#333333":"#bbbbbb"),d=a.bg??a.colors?.["editor.background"]??r?.background??("light"===n?"#ffffff":"#1e1e1e"),l={};for(let[e,a]of Object.entries(i)){let r={},n=-1,i=-1;for(let e of t)for(let t of"string"==typeof e.scope?e.scope.split(","):e.scope??[]){let o=t.trim();o&&a.some(e=>e===o||e.startsWith(`${o}.`))&&(null!=e.settings.foreground&&o.length>=n&&(r.color=e.settings.foreground,n=o.length),null!=e.settings.fontStyle&&o.length>=i&&(r.font_style=e.settings.fontStyle.includes("italic")?"italic":"normal",r.font_weight=e.settings.fontStyle.includes("bold")?700:400,i=o.length))}l[e]=r}return{name:e,type:n,fg:o,bg:d,colors:{...a.colors,"editor.foreground":o,"editor.background":d},textmate:{...a,name:e,type:n,fg:o,bg:d,settings:t},zed:{name:e,appearance:n,style:{"editor.foreground":o,"editor.background":d,syntax:l}}}})(e.name,await e.load()),"diffs")},kkEw(e,a,t){t.d(a,{aD:()=>r.aDj,oW:()=>l,I9:()=>d});var r=t("DBCl"),n=t("SMzt");let i={"ayu-dark":()=>t.e(33247).then(t.bind(t,"eNz5")),"catppuccin-latte":()=>t.e(571858).then(t.bind(t,"R3uT")),"catppuccin-mocha":()=>t.e(402734).then(t.bind(t,"ed7L")),"dark-plus":()=>t.e(574308).then(t.bind(t,"Ql0N")),dracula:()=>t.e(21885).then(t.bind(t,"FUKF")),"everforest-dark":()=>t.e(773959).then(t.bind(t,"dzPG")),"everforest-light":()=>t.e(818495).then(t.bind(t,"UQgL")),"github-dark-default":()=>t.e(370905).then(t.bind(t,"dOHO")),"github-light-default":()=>t.e(722017).then(t.bind(t,"vosZ")),"gruvbox-dark-medium":()=>t.e(631953).then(t.bind(t,"J8sX")),"gruvbox-light-medium":()=>t.e(416361).then(t.bind(t,"Vizg")),"light-plus":()=>t.e(442836).then(t.bind(t,"Vs6L")),"material-theme-darker":()=>t.e(939684).then(t.bind(t,"rhk3")),monokai:()=>t.e(53709).then(t.bind(t,"GBId")),"night-owl":()=>t.e(100450).then(t.bind(t,"DOYB")),nord:()=>t.e(301746).then(t.bind(t,"zkIA")),"one-dark-pro":()=>t.e(391298).then(t.bind(t,"jIEz")),"one-light":()=>t.e(225750).then(t.bind(t,"EiaD")),"rose-pine-dawn":()=>t.e(327938).then(t.bind(t,"iUJo")),"rose-pine-moon":()=>t.e(757265).then(t.bind(t,"MRBZ")),"solarized-dark":()=>t.e(854189).then(t.bind(t,"YQJc")),"solarized-light":()=>t.e(899573).then(t.bind(t,"JJ80")),"tokyo-night":()=>t.e(110734).then(t.bind(t,"QD5o"))},o=[s(n.Rg.AYU,{dark:"ayu-dark"}),s(n.Rg.CATPPUCCIN,{dark:"catppuccin-mocha",light:"catppuccin-latte"}),c(n.Rg.ABSOLUTELY,{dark:{load:()=>t.e(220243).then(t.t.bind(t,"L0sD",19)),name:"Absolutely Dark"},light:{load:()=>t.e(607291).then(t.t.bind(t,"i0wK",19)),name:"Absolutely Light"}}),c(n.Rg.CODEX,{dark:{load:()=>t.e(366084).then(t.t.bind(t,"i4nh",19)),name:"Codex Dark"},light:{load:()=>t.e(61942).then(t.t.bind(t,"sEmq",19)),name:"Codex Light"}}),s(n.Rg.DRACULA,{dark:"dracula"}),s(n.Rg.EVERFOREST,{dark:"everforest-dark",light:"everforest-light"}),s(n.Rg.GITHUB,{dark:"github-dark-default",light:"github-light-default"}),s(n.Rg.GRUVBOX,{dark:"gruvbox-dark-medium",light:"gruvbox-light-medium"}),c(n.Rg.LINEAR,{dark:{load:()=>t.e(101912).then(t.t.bind(t,"Aup8",19)),name:"Linear Dark"},light:{load:()=>t.e(583762).then(t.t.bind(t,"Zmpt",19)),name:"Linear Light"}}),c(n.Rg.LOBSTER,{dark:{load:()=>t.e(233122).then(t.t.bind(t,"Ouzr",19)),name:"Lobster Dark"}}),s(n.Rg.MATERIAL,{dark:"material-theme-darker"}),c(n.Rg.MATRIX,{dark:{load:()=>t.e(894220).then(t.t.bind(t,"t8qm",19)),name:"Matrix Dark"}}),s(n.Rg.MONOKAI,{dark:"monokai"}),s(n.Rg.NIGHT_OWL,{dark:"night-owl"}),s(n.Rg.NORD,{dark:"nord"}),c(n.Rg.NOTION,{dark:{load:()=>t.e(1444).then(t.t.bind(t,"PNJE",19)),name:"Notion Dark"},light:{load:()=>t.e(802582).then(t.t.bind(t,"GQSi",19)),name:"Notion Light"}}),c(n.Rg.OG,{dark:{load:()=>t.e(797075).then(t.t.bind(t,"CABk",19)),name:"OG Dark"}}),c(n.Rg.OSCURANGE,{dark:{load:()=>t.e(660933).then(t.t.bind(t,"xrtt",19)),name:"Oscurange"}}),s(n.Rg.ONE,{dark:"one-dark-pro",light:"one-light"}),c(n.Rg.PROOF,{light:{load:()=>t.e(848341).then(t.t.bind(t,"l9FY",19)),name:"Proof Light"}}),c(n.Rg.RAYCAST,{dark:{load:()=>t.e(720712).then(t.t.bind(t,"NRWZ",19)),name:"Raycast Dark"},light:{load:()=>t.e(323106).then(t.t.bind(t,"Aa5z",19)),name:"Raycast Light"}}),s(n.Rg.ROSE_PINE,{dark:"rose-pine-moon",light:"rose-pine-dawn"}),c(n.Rg.SENTRY,{dark:{load:()=>t.e(929734).then(t.t.bind(t,"ddRp",19)),name:"Sentry Dark"}}),s(n.Rg.SOLARIZED,{dark:"solarized-dark",light:"solarized-light"}),s(n.Rg.TOKYO_NIGHT,{dark:"tokyo-night"}),c(n.Rg.TEMPLE,{dark:{load:()=>t.e(872908).then(t.t.bind(t,"bzAW",19)),name:"Temple Dark"}}),c(n.Rg.VERCEL,{dark:{load:()=>t.e(820950).then(t.t.bind(t,"aE4H",19)),name:"Vercel Dark"},light:{load:()=>t.e(3528).then(t.t.bind(t,"wyj1",19)),name:"Vercel Light"}}),s(n.Rg.VSCODE_PLUS,{dark:"dark-plus",light:"light-plus"}),c(n.Rg.XCODE,{dark:{load:()=>t.e(617562).then(t.t.bind(t,"nao7",19)),name:"Xcode Dark"},light:{load:()=>t.e(600788).then(t.t.bind(t,"W6Nn",19)),name:"Xcode Light"}})];function d(){return o.flatMap(e=>Object.values(e.registrationByVariant)).filter(e=>null!=e)}function l(e,a){let{id:t}=(0,n.aD)(e,a),r=o.find(e=>e.id===t)?.registrationByVariant[a];if(null==r)throw Error(`Missing ${a} code theme registration`);return r}function s(e,a){let t=a.dark,r=a.light;return c(e,{dark:null==t?void 0:{load:()=>i[t](),name:t},light:null==r?void 0:{load:()=>i[r](),name:r}})}function c(e,a){let t={},r=a.dark,n=a.light;return null!=r&&(t.dark=f(r.name,r.load)),null!=n&&(t.light=f(n.name,n.load)),{id:e,registrationByVariant:t}}function f(e,a){let t=null;return{load:async()=>(null==t&&(t=a().then(e=>"object"==typeof e&&null!=e&&"default"in e?e.default:e).catch(e=>{throw t=null,e})),t),name:e}}}};
//# sourceMappingURL=381691.e795dce55e.js.map