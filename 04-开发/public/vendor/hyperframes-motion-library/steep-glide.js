/* Geometry, timing and lighting adapted from Vincentwei1021/video-shotcraft,
 * demos/camera/steep-tilt-glide/SteepTiltGlide.tsx (Apache-2.0).
 * Workbench adaptation: native DOM, editable Chinese layout and screenshot input.
 */
(() => {
  const clamp = n => Math.max(0, Math.min(1, n));
  const cubic = (t, a, b) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
  function bezier(x, a, b, c, d) {
    if (x <= 0 || x >= 1) return clamp(x);
    let lo = 0, hi = 1;
    for (let i = 0; i < 15; i++) {
      const mid = (lo + hi) / 2;
      if (cubic(mid, a, c) < x) lo = mid;
      else hi = mid;
    }
    return cubic((lo + hi) / 2, b, d);
  }
  function slide(frame, accentuated) {
    const progress = frame / 120;
    const eased = accentuated
      ? bezier(progress, .50, .02, .29, 1)
      : bezier(progress, .3, .12, .72, .9);
    return 60 - 4160 * eased;
  }
  const dom = (tag, className, parent, text) => {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    parent.append(node);
    return node;
  };
  function place(parent, x, y, css, content) {
    const node = dom('div', css, parent, content);
    Object.assign(node.style, {position:'absolute', left:x+'px', top:y+'px'});
    return node;
  }
  function floating(parent, x, y, cls, text, land, height, moving) {
    const anchor = place(parent, x, y, '');
    const shadow = dom('div',cls+' glide-float-shadow',anchor,text);
    const face = dom('div',cls,anchor,text);
    moving.push({shadow,face,land,height});
  }
  function createLayer(parent, lag, vars, image) {
    const layer = dom('div','glide-layer',parent);
    const camera = dom('div','glide-camera',layer);
    const wall = dom('div','glide-wall',camera);
    const sheet = dom('div','glide-sheet',wall);
    const moving = [];
    const title = vars.title || '看见工作流程';
    const subtitle = vars.subtitle || '从素材到成片';
    if (image) {
      const bitmap=dom('img','glide-image',sheet);
      bitmap.dataset.glideImage = '';
      bitmap.src=image.src;
      bitmap.alt='';
    } else {
      const header=place(sheet,0,0,'glide-header');
      floating(header,120,64,'glide-small-tab','▦   工作空间',.30,230,moving);
      floating(header,690,12,'glide-brand','▣   hxtao7 剪辑',.42,280,moving);
      ['镜头项目','镜头运动','导出'].forEach((v,i)=>place(header,3050+i*820,85,'glide-tab',v));
      floating(sheet,120,540,'glide-space-name','▣  剪辑台',.54,250,moving);
      floating(sheet,1330,440,'glide-icon-tile','▤   ﹀',.62,260,moving);
      floating(sheet,110,830,'glide-home','⌂   项目概览',.68,260,moving);
      ['收件箱','素材','时间轴'].forEach((v,i)=>floating(sheet,166,1070+i*240,'glide-menu','▫   '+v,.80+i*.06,240,moving));
      place(sheet,2440,1060,'glide-arrow','‹');
      place(sheet,3050,270,'glide-mark','M');
      const right=place(sheet,3560,230,'glide-main');
      place(right,220,200,'glide-title',title);
      place(right,240,480,'glide-tabs','▤  列表      ◫  分镜');
      place(right,240,850,'glide-tag','剪辑中');
      place(right,244,1030,'glide-tab','镜头名称');
      ['开场镜头','录屏演示','剪辑预览'].forEach((v,i)=>place(right,280,1180+i*210,'glide-menu','▪   '+v));
    }
    if (Number(vars.hideGlideCard) !== 1) {
      const card=place(sheet,2620,620,'glide-widget');
      dom('div','glide-widget-label',card, image ? title : '渲染进度');
      dom('div','glide-widget-value',card, image ? subtitle : '72%');
      dom('div','glide-progress',card);
      if (!image) {
        const list=place(sheet,2740,1360,'glide-widget glide-list');
        dom('strong','',list,'镜头清单');
        dom('div','',list,subtitle);
      }
    }
    const shade=dom('div','glide-shade',sheet);
    const edge=dom('div','glide-edge',sheet);
    return {layer,sheet,lag,shade,edge,moving};
  }

  let state;
  function mount(stage,vars,image) {
    if (state) state.root.remove();
    const root=dom('div','glide-root',stage);
    root.dataset.steepGlide='';
    const design=dom('div','glide-design',root);
    design.style.setProperty('--glide-accent',vars.accent || '#8171e9');
    const glow=dom('div','glide-glow',design);
    const layers=[4.8,3.2,1.6,0].map(lag=>createLayer(design,lag,vars,image));
    dom('div','glide-haze',design);
    const textures = Promise.all(Array.from(root.querySelectorAll('img'), bitmap => bitmap.decode().catch(() => {})));
    return {root,design,glow,layers,vars,image,width:0,height:0,textures,paint:Promise.resolve(),time:undefined};
  }
  window.hxtaoRenderSteepGlide = (stage,t,vars,image) => {
    if (!state || state.vars !== vars || state.image !== image) state=mount(stage,vars,image);
    const {root,design,layers,glow}=state;
    root.hidden=false;
    // A large seek can expose previously culled Chromium tiles. Wait for their
    // raster pass when the host requests a still frame for export.
    if (state.time === undefined || Math.abs(t - state.time) > .12) {
      state.paint = new Promise(resolve => requestAnimationFrame(() =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }
    state.time=t;
    if(state.width!==stage.clientWidth || state.height!==stage.clientHeight) {
      state.width=stage.clientWidth; state.height=stage.clientHeight;
      const scale=Math.min(state.width / 1920,state.height / 1080);
      design.style.transform='translate(-50%,-50%) scale('+scale+')';
    }
    const f=120*clamp(t/4);
    const drop=clamp((f-4)/96);
    const darkness=f<18 ? .7-.3*clamp(f/18) : .4*(1-clamp((f-18)/26));
    const accentuated = Number(vars.glideEaseOut) === 1;
    const speed=Math.abs(slide(f-1,accentuated)-slide(f+1,accentuated))/2;
    glow.style.opacity=.15+.85*clamp((f-14)/56);
    const weights=[Math.min(.11,speed*.008),Math.min(.20,speed*.014),Math.min(.30,speed*.021),1];
    layers.forEach(({layer,sheet,lag,shade,edge,moving},index)=>{
      layer.style.opacity=weights[index];
      sheet.style.transform='scale(.62) translateX('+slide(f-lag,accentuated)+'px)';
      shade.style.opacity=darkness;
      edge.style.opacity=Math.min(1,darkness*1.6);
      for(const {shadow,face,land,height} of moving) {
        const lift=height*(1-bezier((drop-land+.32)/.32,.5,.05,.6,1));
        face.style.transform='translate('+(-lift*.34)+'px,'+(-lift*.80)+'px)';
        shadow.style.opacity=lift>2?Math.min(.26,.10+lift*.0011):0;
        shadow.style.transform='translate('+lift*.24+'px,'+lift*.46+'px) scale('+(1+lift*.0012)+')';
        shadow.style.filter='blur('+(9+lift*.13)+'px) brightness(.2) saturate(0)';
      }
    });
  };
  window.hxtaoSteepGlideReady = () => state && !state.root.hidden
    ? Promise.all([state.textures,state.paint]) : Promise.resolve();
  window.hxtaoHideSteepGlide = () => { if (state) state.root.hidden=true; };
})();
